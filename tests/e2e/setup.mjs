// Shared by the browser tests: one browser per file, and a page that collects console errors.
import { chromium } from "playwright";

export const BASE = (process.env.TIDYTEXT_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

export async function start(options = {}) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ...options });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return {
    browser,
    context,
    page,
    errors,
    open: async (path, on = page) => {
      errors.length = 0;
      await on.goto(BASE + path, { waitUntil: "networkidle" });
    },
    input: (on = page) => on.inputValue("[data-input]"),
    output: (on = page) => on.inputValue("[data-output]"),
    toast: (on = page) => on.textContent("[data-toast]"),
    type: (text, on = page) => on.fill("[data-input]", text),
  };
}

// A drop as the browser sends it. Returns false when the page handled it, true when the browser
// would leave the page to show the file.
export const drop = (page, selector, files) =>
  page.evaluate(
    ([target, list]) => {
      const dataTransfer = new DataTransfer();
      for (const { name, text, type = "text/plain" } of list) dataTransfer.items.add(new File([text], name, { type }));
      const event = (kind) => new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer });
      const element = document.querySelector(target);
      element.dispatchEvent(event("dragenter"));
      element.dispatchEvent(event("dragover"));
      return element.dispatchEvent(event("drop"));
    },
    [selector, files],
  );
