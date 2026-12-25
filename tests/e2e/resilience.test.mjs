// Bad networks, assistive technology and display settings.
import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";

import { BASE, start } from "./setup.mjs";

let t;
before(async () => {
  t = await start();
});
after(() => t?.browser.close());
afterEach(() => t.context.unrouteAll());

describe("bad networks", () => {
  for (const file of ["app.js", "transforms.js"]) {
    test(`if ${file} doesn't load, the form still works through the server`, async () => {
      await t.context.route(`**/js/${file}*`, (route) => route.abort());
      await t.open("/");
      assert.equal(await t.page.isVisible('[data-action="copy"]'), false);
      assert.match(await t.page.textContent(".privacy-note"), /sent to our server/);
      await t.type("two   spaces");
      await Promise.all([t.page.waitForNavigation(), t.page.click("[data-submit]", { timeout: 3000 })]);
      assert.equal(await t.output(), "two spaces");
    });
  }

  test("text typed before the scripts arrive is kept and cleaned", async () => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    await t.context.route("**/js/app.js*", async (route) => {
      await gate;
      await route.continue();
    });
    await t.page.goto(`${BASE}/`, { waitUntil: "commit" });
    await t.page.waitForSelector("[data-output]");
    await t.type("typed   early");
    release();
    await t.page.waitForFunction(() => document.querySelector("[data-output]").value === "typed early");
    assert.equal(await t.input(), "typed   early");
    assert.equal(await t.page.locator("[data-example-tag]").count(), 0);
  });

  test("cleaning works offline once the page is open, and sends nothing", async () => {
    await t.open("/");
    const sent = [];
    const note = (request) => sent.push(request.url());
    t.page.on("request", note);
    await t.context.setOffline(true);
    try {
      await t.type("no   network");
      await t.page.selectOption("#case", "upper");
      assert.equal(await t.output(), "NO NETWORK");
    } finally {
      await t.context.setOffline(false);
      t.page.off("request", note);
    }
    assert.deepEqual(sent, []);
  });
});

describe("screen readers and keyboards", () => {
  test("counts are announced once after a pause, not on every key", async () => {
    await t.open("/");
    assert.equal(await t.page.getAttribute('[data-stats="after"]', "aria-live"), null);
    await t.page.evaluate(() => {
      window.announced = [];
      const box = document.querySelector("[data-announce]");
      new MutationObserver(() => window.announced.push(box.textContent)).observe(box, { childList: true });
    });
    await t.type("");
    await t.page.locator("[data-input]").pressSequentially("one  two");
    await t.page.waitForFunction(() => window.announced.length > 0, null, { timeout: 5000 });
    await t.page.waitForTimeout(300);
    const announced = await t.page.evaluate(() => window.announced);
    assert.equal(announced.length, 1);
    assert.match(announced[0], /7 characters.*2 words.*1 line/);
  });

  test("every option works from the keyboard", async () => {
    await t.open("/");
    await t.type("a   b");
    await t.page.focus('input[value="remove_extra_spaces"]');
    await t.page.keyboard.press("Space");
    assert.equal(await t.output(), "a   b");
    await t.page.focus('input[name="line_breaks"]:checked');
    await t.page.keyboard.press("ArrowDown");
    assert.equal(await t.page.inputValue('input[name="line_breaks"]:checked'), "remove");
  });
});

describe("display settings", () => {
  // WCAG 1.4.11: the edges of a control need 3:1 against what's behind them.
  for (const colorScheme of ["light", "dark"]) {
    test(`control borders stand out (${colorScheme})`, async () => {
      const page = await t.browser.newPage({ colorScheme });
      await page.goto(`${BASE}/find-and-replace/`);
      const ratios = await page.evaluate(() => {
        const luminance = (color) => {
          const [r, g, b] = color.match(/[\d.]+/g).map((v) => {
            const c = v / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const page = luminance(getComputedStyle(document.body).backgroundColor);
        return Object.fromEntries(
          [
            'input[type="checkbox"]:not(:checked)',
            'input[type="radio"]:not(:checked)',
            "#sort",
            "[data-find]",
            ".pane",
          ].map((selector) => {
            const border = luminance(getComputedStyle(document.querySelector(selector)).borderTopColor);
            return [selector, (Math.max(border, page) + 0.05) / (Math.min(border, page) + 0.05)];
          }),
        );
      });
      await page.close();
      for (const [selector, ratio] of Object.entries(ratios)) assert.ok(ratio >= 3, `${selector}: ${ratio.toFixed(2)}`);
    });
  }

  test("Windows high contrast shows which boxes are ticked", async () => {
    const context = await t.browser.newContext({ forcedColors: "active" });
    const page = await context.newPage();
    await page.goto(`${BASE}/`);
    // Backgrounds are removed in this mode, so the drawn tick disappears: the browser's own box is needed.
    for (const type of ["checkbox", "radio"]) {
      const look = await page.$eval(`input[type="${type}"]`, (el) => getComputedStyle(el).appearance);
      assert.notEqual(look, "none", type);
    }
    await context.close();
  });

  test("the browser's address bar follows the theme button", async () => {
    const context = await t.browser.newContext({ colorScheme: "light" });
    const page = await context.newPage();
    await page.goto(`${BASE}/`);
    const shown = () =>
      page.evaluate(
        () =>
          [...document.querySelectorAll('meta[name="theme-color"]')].find((m) => !m.media || matchMedia(m.media).matches)
            .content,
      );
    const light = await shown();
    await page.click("[data-theme-toggle]");
    const dark = await shown();
    assert.notEqual(dark, light);
    await page.reload();
    assert.equal(await shown(), dark);
    await page.click("[data-theme-toggle]");
    assert.equal(await shown(), light);
    await context.close();
  });

  test("the smallest phones don't scroll sideways, even with every button showing", async () => {
    const page = await t.browser.newPage({ viewport: { width: 320, height: 640 } });
    await page.goto(`${BASE}/paraphrasing-tool/`, { waitUntil: "networkidle" });
    await page.fill("[data-input]", "word ".repeat(50) + "x".repeat(400));
    await page.click('[data-action="clear"]');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    await page.close();
  });
});
