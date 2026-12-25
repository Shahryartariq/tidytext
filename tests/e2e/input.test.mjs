// Getting text into the tool: files, drops, limits and undo.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { drop, start } from "./setup.mjs";

let t;
before(async () => {
  t = await start();
});
after(() => t?.browser.close());

const openFile = (buffer, name = "notes.txt", mimeType = "text/plain") =>
  t.page.setInputFiles("[data-file]", { name, mimeType, buffer });
const waitForToast = (pattern) =>
  t.page.waitForFunction(
    (source) => new RegExp(source).test(document.querySelector("[data-toast]").textContent),
    pattern.source,
    { timeout: 5000 },
  );
// fill() types character by character through the page, which is slow for very long text.
const setLong = (text) =>
  t.page.evaluate((value) => {
    const box = document.querySelector("[data-input]");
    box.value = value;
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }, text);

describe("opening files", () => {
  const TEXT = "Café “naïve” – 10 €";
  const utf16 = (text, littleEndian) => {
    const bytes = Buffer.from(`\ufeff${text}`, "utf16le");
    return littleEndian ? bytes : bytes.swap16();
  };
  const encodings = {
    "UTF-8": Buffer.from(TEXT, "utf8"),
    "UTF-8 with a byte-order mark": Buffer.from(`\ufeff${TEXT}`, "utf8"),
    "UTF-16 (Notepad's Unicode)": utf16(TEXT, true),
    "UTF-16 big endian": utf16(TEXT, false),
    "Windows-1252 (Notepad's ANSI)": Buffer.from("Caf\xe9 \x93na\xefve\x94 \x96 10 \x80", "latin1"),
  };
  for (const [name, buffer] of Object.entries(encodings)) {
    test(`reads ${name}`, async () => {
      await t.open("/");
      // The browser can bring back the box's last content on a reload, so start from other text.
      await t.type("before");
      await openFile(buffer);
      await waitForToast(/^(?:Opened|That file)/);
      assert.equal(await t.input(), TEXT);
    });
  }

  test("refuses pictures, Word files and files over 5 MB, and keeps the text", async () => {
    await t.open("/");
    await t.type("my text");
    await openFile(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, 2]), "photo.txt");
    await waitForToast(/isn't plain text/);
    await openFile(Buffer.from("PK"), "letter.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    await waitForToast(/isn't plain text/);
    await openFile(Buffer.alloc(5 * 1024 * 1024 + 1, "a"));
    await waitForToast(/over 5 MB/);
    assert.equal(await t.input(), "my text");
  });

  test("an empty file empties the box", async () => {
    await t.open("/");
    await openFile(Buffer.from(""));
    await waitForToast(/^Opened/);
    assert.equal(await t.input(), "");
    assert.equal(await t.output(), "");
  });

  test("a long file is cut at the limit without splitting an emoji", async () => {
    await t.open("/");
    await openFile(Buffer.from("a".repeat(199_999) + "😀 and more"));
    await waitForToast(/first 200,000/);
    assert.equal(await t.input(), "a".repeat(199_999));
  });

  test("Windows line breaks don't use up the limit", async () => {
    await t.open("/");
    await openFile(Buffer.from("abc\r\n".repeat(45_000)));
    await waitForToast(/^(?:Opened|Only)/);
    assert.equal((await t.input()).length, 180_000);
  });

  test("when two files are opened quickly, the last one stays", async () => {
    await t.open("/");
    await t.page.evaluate(() => {
      const read = Blob.prototype.arrayBuffer;
      const text = Blob.prototype.text;
      const wait = (blob) => new Promise((resolve) => setTimeout(resolve, blob.name === "slow.txt" ? 400 : 0));
      Blob.prototype.arrayBuffer = function () {
        return wait(this).then(() => read.call(this));
      };
      Blob.prototype.text = function () {
        return wait(this).then(() => text.call(this));
      };
    });
    await openFile(Buffer.from("the first file"), "slow.txt");
    await openFile(Buffer.from("the second file"), "quick.txt");
    await t.page.waitForTimeout(800);
    assert.equal(await t.input(), "the second file");
  });
});

describe("dropping files", () => {
  test("a file dropped anywhere on the page opens instead of replacing the page", async () => {
    for (const target of ["footer", "[data-output]", "h1"]) {
      await t.open("/");
      assert.equal(await drop(t.page, target, [{ name: "a.txt", text: "dropped  text" }]), false, target);
      await waitForToast(/^Opened a\.txt/);
      assert.equal(await t.input(), "dropped  text");
      assert.equal(await t.page.locator(".is-dropping").count(), 0);
    }
  });

  test("dragging text inside the page is left alone", async () => {
    await t.open("/");
    const handled = await t.page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData("text/plain", "words");
      const event = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer });
      document.querySelector("[data-input]").dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(handled, false);
  });
});

describe("undo", () => {
  test("brings back text that Clear removed", async () => {
    await t.open("/");
    await t.type("an hour of   work");
    assert.equal(await t.page.isVisible('[data-action="undo"]'), false);
    const place = () => t.page.locator('[data-action="clear"]').boundingBox();
    const before = await place();
    await t.page.click('[data-action="clear"]');
    // Undo must not push Clear away and land under the pointer: a double click would undo at once.
    assert.deepEqual(await place(), before);
    assert.equal(await t.input(), "");
    await t.page.click('[data-action="undo"]', { timeout: 3000 });
    assert.equal(await t.input(), "an hour of   work");
    assert.equal(await t.output(), "an hour of work");
    assert.equal(await t.page.isVisible('[data-action="undo"]'), false);
    assert.equal(await t.page.evaluate(() => document.activeElement.id), "input");
  });

  test("brings back text that a file replaced, until you type", async () => {
    await t.open("/");
    await t.type("my draft");
    await openFile(Buffer.from("a file"));
    await waitForToast(/^Opened/);
    await t.page.click('[data-action="undo"]', { timeout: 3000 });
    assert.equal(await t.input(), "my draft");

    await openFile(Buffer.from("another file"));
    await t.page.waitForSelector('[data-action="undo"]:visible', { timeout: 3000 });
    await t.type("typed over it");
    assert.equal(await t.page.isVisible('[data-action="undo"]'), false);
  });

  test("isn't offered for the example text", async () => {
    await t.open("/");
    await t.page.click('[data-action="clear"]');
    assert.equal(await t.page.isVisible('[data-action="undo"]'), false);
  });
});

describe("very long text", () => {
  test("download right after typing holds the new text, not the old result", async () => {
    await t.open("/");
    // Long text is cleaned after a short pause in typing; both happen here within that pause.
    const text = await t.page.evaluate(async () => {
      let blob;
      URL.createObjectURL = (b) => {
        blob = b;
        return "#";
      };
      const box = document.querySelector("[data-input]");
      box.value = "new   words ".repeat(5000);
      box.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector('[data-action="download"]').click();
      return blob.text();
    });
    assert.equal(text, "new words ".repeat(5000).trim());
  });

  test("says when the box is full", async () => {
    await t.open("/");
    await setLong("a".repeat(200_000));
    assert.match(await t.toast(), /200,000 character limit/);
  });

  test("Download explains why there is nothing to download", async () => {
    await t.open("/find-and-replace/");
    const download = '[data-action="download"]';
    await setLong("a".repeat(100_000));
    await t.page.fill('input[name="find"]', "a");
    await t.page.fill('input[name="replace"]', "b".repeat(100));
    await t.page.click(download);
    assert.match(await t.toast(), /shorter replacement/);

    await t.page.fill('input[name="replace"]', "");
    await t.page.click(download);
    assert.match(await t.toast(), /result is empty/);

    await t.page.click('[data-action="clear"]');
    await t.page.click(download);
    assert.match(await t.toast(), /Paste some text first/);
  });
});
