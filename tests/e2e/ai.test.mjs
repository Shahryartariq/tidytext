// "Paraphrase with AI", with the real worker and a stand-in for the 250 MB model.
import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";

import { start } from "./setup.mjs";

const LIBRARY = "https://cdn.jsdelivr.net/**";
const RUN = '[data-action="ai"]';
const CANCEL = '[data-action="ai-cancel"]';
let t;

before(async () => {
  t = await start();
});
after(() => t?.browser.close());
afterEach(() => t.context.unrouteAll());

// `body` is the pipeline() function the worker calls in place of the real library.
const open = async (body) => {
  await t.context.route(LIBRARY, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      headers: { "access-control-allow-origin": "*" },
      body: `export const env = {};
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const shout = async (prompt) => [{ generated_text: prompt.replace("paraphrase: ", "").toUpperCase() }];
        export async function pipeline(task, model, options) { ${body} }`,
    }),
  );
  await t.open("/paraphrasing-tool/");
  await t.page.evaluate(() => {
    window.statuses = [];
    const box = document.querySelector("[data-ai-status]");
    new MutationObserver(() => window.statuses.push(box.textContent)).observe(box, { childList: true });
  });
};
const status = () => t.page.textContent("[data-ai-status]");
const waitForStatus = (pattern) =>
  t.page.waitForFunction(
    (source) => new RegExp(source).test(document.querySelector("[data-ai-status]").textContent),
    pattern.source,
    { timeout: 10_000 },
  );
const focused = () => t.page.evaluate(() => document.activeElement.dataset.action);

describe("paraphrase with AI", () => {
  test("rewrites sentence by sentence and keeps lines, spacing and abbreviations", async () => {
    await open("return shout;");
    await t.type("Dr. Smith paid 1.5 million. It worked!\n\n- 42 -\nlast line");
    await t.page.click(RUN);
    await waitForStatus(/^Done/);
    assert.equal(await t.output(), "DR. SMITH PAID 1.5 MILLION. IT WORKED!\n\n- 42 -\nLAST LINE");
    assert.equal(await t.page.isVisible("[data-ai-tag]"), true);
    const statuses = await t.page.evaluate(() => window.statuses);
    assert.ok(statuses.includes("Paraphrasing sentence 3 of 3…"), statuses.join(" | "));
    assert.deepEqual(t.errors, []);
  });

  test("the result goes away when the text changes", async () => {
    await open("return shout;");
    await t.type("some words");
    await t.page.click(RUN);
    await waitForStatus(/^Done/);
    await t.type("other words");
    assert.equal(await t.output(), "other words");
    assert.equal(await t.page.isVisible("[data-ai-tag]"), false);
  });

  test("the model version is pinned, so it can't change under the site", async () => {
    await open("return async () => [{ generated_text: String(options.revision) }];");
    await t.type("which version");
    await t.page.click(RUN);
    await waitForStatus(/^Done/);
    assert.match(await t.output(), /^[0-9a-f]{40}$/);
  });

  test("shows the download, then says the model is getting ready", async () => {
    await open(`
      const file = { status: "progress", file: "model.onnx", total: 250e6 };
      options.progress_callback({ ...file, loaded: 125e6 });
      await wait(100);
      options.progress_callback({ ...file, loaded: 250e6 });
      await wait(100);
      return shout;`);
    await t.type("some words");
    await t.page.click(RUN);
    await waitForStatus(/^Done/);
    const statuses = await t.page.evaluate(() => window.statuses);
    const half = statuses.indexOf("Downloading the AI model: 125 MB of 250 MB");
    assert.notEqual(half, -1, statuses.join(" | "));
    // Starting the model takes a minute after the download: "250 MB of 250 MB" looks stuck.
    assert.match(statuses[half + 1], /ready/);
  });

  test("Cancel stops it, and the keyboard focus follows the buttons", async () => {
    await open("return new Promise(() => {});");
    await t.type("some words");
    await t.page.focus(RUN);
    await t.page.keyboard.press("Enter");
    await t.page.waitForSelector(`${CANCEL}:visible`);
    assert.equal(await focused(), "ai-cancel");
    await t.page.keyboard.press("Enter");
    assert.match(await status(), /^Stopped/);
    assert.equal(await focused(), "ai");
    assert.equal(await t.page.isEnabled(RUN), true);
    assert.equal(await t.output(), "some words");
  });

  test("text changed during the run is not overwritten", async () => {
    await open("await wait(400); return shout;");
    await t.type("first text");
    await t.page.click(RUN);
    await t.type("second text");
    await waitForStatus(/changed while the AI was working/);
    assert.equal(await t.output(), "second text");
  });

  test("a failure is explained, and the next run can work", async () => {
    await open(`
      self.runs = (self.runs ?? 0) + 1;
      if (self.runs === 1) throw new Error("out of memory");
      if (self.runs === 2) throw new TypeError("Failed to fetch");
      return shout;`);
    await t.type("some words");
    await t.page.click(RUN);
    await waitForStatus(/couldn't finish: out of memory/);
    await t.page.click(RUN);
    await waitForStatus(/[Cc]heck your connection/);
    await t.page.click(RUN);
    await waitForStatus(/^Done/);
    assert.equal(await t.output(), "SOME WORDS");
  });

  test("offline, it says so and the text stays", async () => {
    await t.context.route(LIBRARY, (route) => route.abort());
    await t.open("/paraphrasing-tool/");
    await t.type("some words");
    await t.page.click(RUN);
    await waitForStatus(/Check your connection/);
    assert.equal(await t.page.isEnabled(RUN), true);
    assert.equal(await t.output(), "some words");
  });

  test("asks for text when the box is empty", async () => {
    await open("return shout;");
    await t.page.click('[data-action="clear"]');
    await t.page.click(RUN);
    assert.match(await t.toast(), /Paste some text first/);
    assert.equal(await t.page.isVisible(CANCEL), false);
  });
});
