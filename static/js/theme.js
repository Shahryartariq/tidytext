// Loaded in <head> (not deferred) so the saved theme applies before the first paint.
(() => {
  const root = document.documentElement;
  const KEY = "tidytext-theme";
  const system = window.matchMedia("(prefers-color-scheme: dark)");

  const read = () => {
    try {
      const saved = localStorage.getItem(KEY);
      return saved === "light" || saved === "dark" ? saved : "auto";
    } catch {
      return "auto";
    }
  };
  const write = (value) => {
    try {
      if (value === "auto") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, value);
    } catch {
      /* storage unavailable (private mode): the choice lasts for this page only */
    }
  };
  // The browser's own bar takes its color from these two tags: one for light, one for dark.
  const bars = [...document.querySelectorAll('meta[name="theme-color"]')].map((tag) => ({ tag, own: tag.content }));
  const applyTheme = (value) => {
    if (value === "auto") delete root.dataset.theme;
    else root.dataset.theme = value;
    const chosen = bars.find(({ tag }) => tag.media.includes(value));
    for (const { tag, own } of bars) tag.content = (chosen ?? { own }).own;
  };
  // The theme on screen right now: the saved choice, or else the device setting.
  const shown = () => root.dataset.theme || (system.matches ? "dark" : "light");

  root.classList.add("js");
  // If app.js can't load or run (a dropped connection, a very old browser), take the "js" mark away
  // again: the page then shows the plain form, which the server cleans.
  const fallBack = (event) => {
    const source = event.target?.src || event.filename || "";
    if (!("ready" in root.dataset) && /\/js\/(?:app|transforms)\.js/.test(source)) root.classList.remove("js");
  };
  window.addEventListener("error", fallBack, true);
  applyTheme(read());

  document.addEventListener("DOMContentLoaded", () => {
    const button = document.querySelector("[data-theme-toggle]");
    if (!button) return;
    const render = () => {
      button.setAttribute("aria-label", shown() === "dark" ? "Switch to light theme" : "Switch to dark theme");
    };
    render();
    // One click always flips what's on screen. Choosing the device's own theme goes back to
    // following the device, so the page keeps up if that setting changes later.
    button.addEventListener("click", () => {
      const next = shown() === "dark" ? "light" : "dark";
      const value = next === (system.matches ? "dark" : "light") ? "auto" : next;
      write(value);
      applyTheme(value);
      render();
    });
    system.addEventListener("change", render);
  });
})();
