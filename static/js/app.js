// Instant, in-browser cleaning. The server only formats text when JavaScript is off.
// Load transforms.js with this file's ?v=<build id>, so a cached copy from an older deploy
// can never run alongside the new page (it would silently ignore new options).
const { MAX_OUTPUT_CHARS, OutputTooLarge, apply, details, humanize, normalizeNewlines, stats } = await import(
  `./transforms.js${new URL(import.meta.url).search}`
).catch((error) => {
  // Nothing here works without it, so show the plain form that the server cleans (see theme.js).
  document.documentElement.classList.remove("js");
  throw error;
});

const MAX_CHARS = 200_000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const form = document.querySelector("[data-tool]");

if (form) {
  const input = form.querySelector("[data-input]");
  const output = form.querySelector("[data-output]");
  const before = form.querySelector('[data-stats="before"]');
  const after = form.querySelector('[data-stats="after"]');
  // The word count panel sits below the form, not inside it.
  const detailBox = document.querySelector("[data-details]");
  const fileInput = form.querySelector("[data-file]");
  const inputPane = input.closest(".pane");
  const toast = form.querySelector("[data-toast]");
  const errorBox = form.querySelector(".form-error");
  const exampleTag = form.querySelector("[data-example-tag]");
  const undoButton = form.querySelector('[data-action="undo"]');
  const announcer = form.querySelector("[data-announce]");
  const resetButton = form.querySelector('[data-action="reset"]');
  const copyButton = form.querySelector('[data-action="copy"]');
  const optionFields = [...form.querySelectorAll(".toolbar input, .toolbar select")];
  const fmt = new Intl.NumberFormat("en-US");
  const LABELS = ["characters", "words", "lines"];

  const readOptions = () => ({
    lineBreaks: form.querySelector('input[name="line_breaks"]:checked')?.value ?? "keep",
    textCase: form.elements.case.value,
    sort: form.elements.sort.value,
    find: form.elements.find.value,
    replace: form.elements.replace.value,
    flags: [...form.querySelectorAll('input[name="flags"]:checked')].map((el) => el.value),
  });

  const delta = (a, b) => (b > a ? `+${fmt.format(b - a)}` : `−${fmt.format(a - b)}`);
  const label = (key, n) => ` ${key.slice(0, -1)}${n === 1 ? "" : "s"}`;
  const duration = (seconds) => {
    if (seconds < 60) return `${seconds} sec`;
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return rest === 0 || minutes >= 10 ? `${minutes} min` : `${minutes} min ${rest} sec`;
  };

  // Renders "1,240 characters −312" for each stat; the mark shows the change.
  const renderStats = (target, a, b) => {
    target.replaceChildren(
      ...LABELS.map((key) => {
        const span = document.createElement("span");
        const value = document.createElement("b");
        value.textContent = fmt.format(b[key]);
        span.append(value, label(key, b[key]));
        if (a[key] !== b[key]) {
          const mark = document.createElement("mark");
          mark.className = "delta";
          mark.textContent = delta(a[key], b[key]);
          span.append(" ", mark);
        }
        return span;
      }),
    );
  };

  const renderDetails = (text, s) => {
    if (!detailBox) return;
    const d = details(text);
    const values = {
      words: fmt.format(s.words),
      characters: fmt.format(s.characters),
      lines: fmt.format(s.lines),
      characters_no_spaces: fmt.format(d.characters_no_spaces),
      sentences: fmt.format(d.sentences),
      paragraphs: fmt.format(d.paragraphs),
      reading_seconds: duration(d.reading_seconds),
      speaking_seconds: duration(d.speaking_seconds),
    };
    for (const [key, value] of Object.entries(values)) {
      const cell = detailBox.querySelector(`[data-detail="${key}"]`);
      if (cell) cell.textContent = value;
    }
  };

  // The page's own markup holds the tool's preset, so "changed" means "differs from the HTML".
  const isChanged = (el) => {
    if (el.tagName === "SELECT") return [...el.options].some((o) => o.selected !== o.defaultSelected);
    if (el.type === "radio" || el.type === "checkbox") return el.checked !== el.defaultChecked;
    return el.value !== el.defaultValue;
  };

  const resetOptions = () => {
    for (const el of optionFields) {
      if (el.tagName === "SELECT") for (const o of el.options) o.selected = o.defaultSelected;
      else if (el.type === "radio" || el.type === "checkbox") el.checked = el.defaultChecked;
      else el.value = el.defaultValue;
    }
    update();
  };

  // Nothing to fix was chosen (the word counter, say), so "already clean" would be misleading.
  const isNoop = (o) =>
    o.lineBreaks === "keep" && o.textCase === "keep" && o.sort === "keep" && !o.flags.length && !o.find;

  // Paraphrase with AI (only on pages that offer it) stands in for the Paraphrase step: the
  // other options run first, the model rewrites the result, then Humanize runs on top. It's
  // kept until the text or those other options change.
  const aiPanel = form.querySelector("[data-ai]");
  const aiTag = form.querySelector("[data-ai-tag]");
  const LATE_FLAGS = ["paraphrase", "humanize"];
  const beforeAi = (options) => ({ ...options, flags: options.flags.filter((f) => !LATE_FLAGS.includes(f)) });
  const aiKey = (options) => JSON.stringify([input.value, beforeAi(options)]);
  let ai = null; // { key, text }

  const clean = (options) => {
    if (ai && ai.key !== aiKey(options)) ai = null;
    if (aiTag) aiTag.hidden = !ai;
    if (!ai) return apply(input.value, options);
    return options.flags.includes("humanize") ? humanize(ai.text) : ai.text;
  };

  const note = (className, text) => {
    const span = Object.assign(document.createElement("span"), { className });
    span.textContent = text;
    after.replaceChildren(span);
  };
  const TOO_LARGE = `That replacement would make the text longer than ${fmt.format(MAX_OUTPUT_CHARS)} characters. Use a shorter replacement.`;

  // Screen readers hear the new counts once typing pauses, not on every key.
  let announceTimer = 0;
  let loaded = false;
  const announce = () => {
    clearTimeout(announceTimer);
    if (!loaded) return;
    announceTimer = setTimeout(() => {
      announcer.textContent = [...after.children].map((el) => el.textContent).join(", ");
    }, 1000);
  };

  // Very long text is cleaned once typing pauses, so the page stays responsive.
  let timer = 0;
  let tooLarge = false;
  const update = () => {
    clearTimeout(timer);
    timer = 0;
    tooLarge = false;
    errorBox?.remove();
    announce();
    const options = readOptions();
    const a = stats(input.value);
    renderStats(before, a, a);
    let cleaned;
    try {
      cleaned = clean(options);
    } catch (error) {
      if (!(error instanceof OutputTooLarge)) throw error;
      tooLarge = true;
      output.value = "";
      note("too-large", TOO_LARGE);
      renderDetails("", stats(""));
      if (resetButton) resetButton.hidden = !optionFields.some(isChanged);
      return;
    }
    output.value = cleaned;
    const b = stats(cleaned);
    if (input.value === "") after.replaceChildren();
    else if (cleaned === input.value && !isNoop(options)) note("already-clean", "Already clean, nothing to change");
    else renderStats(after, a, b);
    renderDetails(cleaned, b);
    if (resetButton) resetButton.hidden = !optionFields.some(isChanged);
  };

  // The page opens with example text. Once the visitor brings their own, drop the label. They may
  // have typed before this script arrived, or the browser may have restored their text on a reload.
  let showingExample = Boolean(exampleTag);
  const leaveExample = () => {
    showingExample = false;
    exampleTag?.remove();
  };
  if (input.value !== input.defaultValue) leaveExample();

  const schedule = () => {
    clearTimeout(timer);
    if (input.value.length > 50_000) timer = setTimeout(update, 150);
    else update();
  };
  // Copy and download must not hand over the result from before the pause.
  const finishTyping = () => {
    if (timer) update();
  };

  // The toast doubles as the screen reader announcement; `quiet` announces without showing it.
  let toastTimer = 0;
  const say = (message, { quiet = false } = {}) => {
    toast.textContent = message;
    toast.classList.toggle("is-visible", !quiet);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2400);
  };

  // Clear, Paste and opening a file replace everything in the box, so keep the old text for Undo.
  let undoText = "";
  const offerUndo = (text) => {
    undoText = text;
    undoButton.hidden = !text;
  };

  const replaceInput = (text) => {
    const old = showingExample ? "" : input.value;
    leaveExample();
    input.value = text;
    offerUndo(old === input.value ? "" : old);
    update();
  };

  const undo = () => {
    input.value = undoText;
    offerUndo("");
    update();
    input.focus();
    say("Your text is back");
  };

  const setInput = (raw, message) => {
    const text = normalizeNewlines(raw);
    const trimmed = text.length > MAX_CHARS;
    // Don't cut an emoji in half: a lone first half is an invalid character.
    const cut = /[\ud800-\udbff]/.test(text[MAX_CHARS - 1]) ? MAX_CHARS - 1 : MAX_CHARS;
    replaceInput(trimmed ? text.slice(0, cut) : text);
    say(trimmed ? `Only the first ${fmt.format(MAX_CHARS)} characters were kept.` : message);
  };

  // Why there is nothing to copy or download, or "" when there is.
  const nothingTo = (action) => {
    if (output.value) return "";
    if (tooLarge) return TOO_LARGE;
    if (input.value) return `The result is empty, so there's nothing to ${action}.`;
    return `Nothing to ${action} yet. Paste some text first.`;
  };

  let copyTimer = 0;
  const copy = async () => {
    finishTyping();
    const problem = nothingTo("copy");
    if (problem) return say(problem);
    try {
      await navigator.clipboard.writeText(output.value);
    } catch {
      // Older browsers and pages without clipboard permission.
      output.select();
      if (!document.execCommand("copy")) return say("Couldn't copy. Press Ctrl+C (or ⌘C) to copy the selected text.");
    }
    say("Copied to clipboard", { quiet: true });
    copyButton.textContent = "Copied";
    copyButton.classList.add("is-done");
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copyButton.textContent = "Copy";
      copyButton.classList.remove("is-done");
    }, 1600);
  };

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return say("Your clipboard is empty.");
      setInput(text, "Pasted from clipboard");
    } catch {
      input.focus();
      say("Press Ctrl+V (or ⌘V) to paste.");
    }
  };

  const download = () => {
    finishTyping();
    const problem = nothingTo("download");
    if (problem) return say(problem);
    const url = URL.createObjectURL(new Blob([output.value], { type: "text/plain;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: "tidytext.txt" });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say("Downloaded tidytext.txt");
  };

  const clear = () => {
    replaceInput("");
    input.focus();
  };

  // Files are read on this device only; nothing is uploaded.
  const looksLikeText = (file) =>
    file.type.startsWith("text/") ||
    /\.(txt|md|csv|tsv|html?|json|log|srt|xml)$/i.test(file.name) ||
    file.type === "application/json" ||
    file.type === "";

  // UTF-8 first. Windows also saves text as UTF-16 (marked by its first two bytes) and, in older
  // programs, as Windows-1252, which is what's left when the bytes aren't valid UTF-8.
  const decode = (buffer) => {
    const [first, second] = new Uint8Array(buffer);
    if (first === 0xff && second === 0xfe) return new TextDecoder("utf-16le").decode(buffer);
    if (first === 0xfe && second === 0xff) return new TextDecoder("utf-16be").decode(buffer);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch {
      return new TextDecoder("windows-1252").decode(buffer);
    }
  };

  let opening = 0;
  const openFile = async (file) => {
    if (!file) return;
    const turn = ++opening;
    if (!looksLikeText(file)) return say("That file isn't plain text. Try a .txt, .csv or .md file.");
    if (file.size > MAX_FILE_BYTES) return say("That file is over 5 MB. Try a smaller one.");
    try {
      const text = decode(await file.arrayBuffer());
      if (turn !== opening) return; // another file was opened in the meantime
      // A NUL character means a binary file (an image, a Word document) that slipped through.
      if (text.includes("\u0000")) return say("That file isn't plain text. Try a .txt, .csv or .md file.");
      setInput(text, `Opened ${file.name}`);
    } catch {
      say("That file couldn't be read.");
    }
  };

  let worker = null;
  let aiRun = 0;
  const aiButton = aiPanel?.querySelector('[data-action="ai"]');
  const aiCancel = aiPanel?.querySelector('[data-action="ai-cancel"]');
  const aiStatusBox = aiPanel?.querySelector("[data-ai-status-box]");
  const aiProgress = aiPanel?.querySelector("[data-ai-progress]");
  const aiStatus = aiPanel?.querySelector("[data-ai-status]");
  const mb = (bytes) => `${fmt.format(Math.round(bytes / 1e6))} MB`;

  const showAi = (message, { busy = true, fraction = null } = {}) => {
    aiStatusBox.hidden = false;
    aiStatus.textContent = message;
    aiProgress.hidden = !busy;
    if (fraction === null) aiProgress.removeAttribute("value");
    else aiProgress.value = Math.round(fraction * 100);
    // A disabled or hidden button drops the keyboard focus, so hand it to the other one first.
    const [from, to] = busy ? [aiButton, aiCancel] : [aiCancel, aiButton];
    const focused = document.activeElement === from;
    aiButton.disabled = busy;
    aiCancel.hidden = !busy;
    if (focused) to.focus();
  };
  const AI_OFFLINE = "Check your connection and try again.";

  const stopAi = () => {
    worker?.terminate();
    worker = null;
    aiRun += 1;
    showAi("Stopped. The downloaded part of the model is kept for next time.", { busy: false });
  };

  const runAi = () => {
    if (!input.value.trim()) return say("Paste some text first.");
    const options = readOptions();
    let prepared;
    try {
      prepared = apply(input.value, beforeAi(options));
    } catch (error) {
      if (!(error instanceof OutputTooLarge)) throw error;
      return say(TOO_LARGE);
    }
    const key = aiKey(options);
    const run = ++aiRun;
    worker ??= new Worker(aiPanel.dataset.worker, { type: "module" });
    worker.onmessage = ({ data }) => {
      if (run !== aiRun) return;
      if (data.type === "status") showAi(data.text);
      else if (data.type === "download" && data.loaded >= data.total) showAi("Getting the AI model ready…");
      else if (data.type === "download")
        showAi(`Downloading the AI model: ${mb(data.loaded)} of ${mb(data.total)}`, { fraction: data.loaded / data.total });
      else if (data.type === "progress")
        showAi(`Paraphrasing sentence ${data.done} of ${data.total}…`, { fraction: data.done / data.total });
      else if (data.type === "error")
        showAi(/fetch|network/i.test(data.message) ? `The AI model couldn't be downloaded. ${AI_OFFLINE}` : `The AI couldn't finish: ${data.message}`, {
          busy: false,
        });
      else if (data.type === "result") {
        if (key !== aiKey(readOptions())) {
          showAi("Your text or options changed while the AI was working. Run it again.", { busy: false });
          return;
        }
        ai = { key, text: data.text };
        update();
        showAi("Done. The AI result is shown until you change your text. AI output is machine generated.", {
          busy: false,
        });
        say("Paraphrased with AI", { quiet: true });
      }
    };
    worker.onerror = () => {
      worker?.terminate();
      worker = null;
      showAi(`The AI couldn't start. ${AI_OFFLINE}`, { busy: false });
    };
    showAi("Starting the AI…");
    worker.postMessage({ id: run, text: prepared });
  };

  input.addEventListener("input", () => {
    leaveExample();
    offerUndo("");
    schedule();
    // The box stops accepting text at the limit, so say why instead of failing silently.
    if (input.value.length >= MAX_CHARS) say(`That's the ${fmt.format(MAX_CHARS)} character limit. Anything after it was left out.`);
  });
  // Pasting over the untouched example replaces it, instead of mixing the two.
  input.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text/plain");
    if (!showingExample || !text) return;
    event.preventDefault();
    setInput(text, "Replaced the example with your text");
  });
  // Ctrl+Enter (⌘+Enter on a Mac) copies the clean text from anywhere in the tool.
  form.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      copy();
    }
  });
  form.addEventListener("input", (event) => {
    if (event.target.matches('input[type="text"]')) update();
  });
  form.addEventListener("change", (event) => {
    if (event.target === fileInput) {
      openFile(fileInput.files[0]);
      fileInput.value = "";
    } else if (event.target !== input && event.target.type !== "text") {
      update();
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    update();
  });
  form.addEventListener("click", (event) => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (action === "copy") copy();
    else if (action === "paste") paste();
    else if (action === "open") fileInput.click();
    else if (action === "download") download();
    else if (action === "clear") clear();
    else if (action === "undo") undo();
    else if (action === "reset") resetOptions();
    else if (action === "ai") runAi();
    else if (action === "ai-cancel") stopAi();
  });

  // Drop a text file anywhere: outside a drop area the browser would leave the page to show the
  // file, and the visitor's text would be gone.
  const hasFiles = (event) => Boolean(event.dataTransfer?.types.includes("Files"));
  let dragDepth = 0;
  document.addEventListener("dragenter", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth += 1;
    inputPane.classList.add("is-dropping");
  });
  document.addEventListener("dragover", (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
  document.addEventListener("dragleave", (event) => {
    if (!hasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) inputPane.classList.remove("is-dropping");
  });
  document.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    inputPane.classList.remove("is-dropping");
    openFile(event.dataTransfer.files[0]);
  });

  update();
  loaded = true;
}

// Tells theme.js that the buttons work, so it doesn't fall back to the server form.
document.documentElement.dataset.ready = "";
