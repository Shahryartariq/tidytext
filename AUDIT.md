# Audit, 24 December 2026

A full check of TidyText before calling it production-ready: every flow in the running app, the cleaning rules, performance, SEO, accessibility, security, setup and tests. Locations point to the code before the fixes (commit `32ae39c`).

## The project

TidyText cleans up copied text for anyone who pastes from PDFs, emails, web pages or spreadsheets: line breaks, spaces, duplicates, letter case, grammar slips, wording and word counts. It is one page with 19 landing pages that preset its options. Cleaning runs in the browser (`static/js/transforms.js`); the same rules in Python (`tools/transforms.py`) serve visitors without JavaScript. There is no database, login, cookie or stored text.

**Finished:** all 19 tools, find and replace, word count, copy, download, open and drop files, themes, the form without JavaScript, the AI paraphraser (beta), sitemap and structured data, optional Google Analytics. **Half-built or stubbed:** nothing in the code. The licence review of the AI model in `ROADMAP.md` is still open.

## Baseline

| Check | Result before any change |
| --- | --- |
| Install (`make install`, `npm ci`) | Pass |
| Lint | Pass |
| Type check | The project has none |
| JavaScript tests | 87 of 87 pass |
| Python tests | **Fail**: 65 tests, one fails (worst-case timing, 12 inputs over 2 seconds on a busy PC) |
| Browser tests | 14 of 15 pass; the clipboard test **fails** on Windows |
| Deploy checks, dependency audit | Pass |
| Docker image | Builds and runs |
| `make serve` | **Fails**: no secret key, and Gunicorn doesn't run on Windows |
| axe, 7 pages in light and dark at three sizes | 0 violations |
| Lighthouse, desktop home page | 100 in every category; LCP 0.4 s, CLS 0, 83 KB |
| Python and JavaScript on 20,000 random texts | **1,757 differ** |

## Findings

No finding is critical: nothing leaked, stored or uploaded a visitor's text.

### Cleaning rules

| ID | Severity | Where | What was wrong | Fix | Status |
| --- | --- | --- | --- | --- | --- |
| A-01 | High | `tools/transforms.py:42`, `static/js/transforms.js:26` | "Remove invisible characters", on by default, broke joined emoji (👩‍💻 became 👩💻) and the joiners that shape Persian, Urdu and Hindi words | Keep a joiner between two characters that need it | Fixed |
| A-02 | High | `tools/transforms.py:285`, `:345`, `:419`, `:448` | Rules that changed the meaning or made wrong English: "the majority of the users" became "most the users", "a very good" became "a excellent", "your purchase" became "your buy", "could of course" became "could have course", "not loose" became "not lose" | Match more of the sentence before a rewrite, choose "a" or "an" with the new word, and leave phrases that would break | Fixed |
| A-03 | Medium | `tools/transforms.py:54` | "I" was capitalised in i5, i18n, i/o and snake_i | Only a separate word "i" | Fixed |
| A-04 | Medium | `tools/transforms.py:56` | Words split by a soft or Unicode hyphen at a line end, as many PDFs do, were not rejoined | Accept all three hyphens, and rejoin before invisible characters are removed | Fixed |
| A-05 | Medium | `tools/transforms.py:45` | Wide, thin and figure spaces, and blank lines that hold them, were left behind | Treat every width of space as a space (the Chinese and Japanese one is kept) | Fixed |
| A-06 | Medium | `tools/transforms.py:83`, `:86` | "Remove HTML tags" glued table cells and some blocks together, and left entities such as `&eacute;` | A tab between cells, more block tags, more entities | Fixed |
| A-07 | Medium | `tools/transforms.py` (punctuation) | "Remove punctuation" glued words: "fast—and" became "fastand" | A space where a dash, slash or dots join two words | Fixed |
| A-08 | Medium | `tools/transforms.py:42` | Hidden direction marks, common in copied phone numbers, were kept | Remove them, except inside right-to-left text | Fixed |
| A-09 | Medium | `static/js/transforms.js:498`, `:588`, `:648` | The two versions gave different results for control characters, numerals such as Ⅷ and the sorting of rare characters, and both crashed on "diſcuſs" | One explicit list of spaces and letters in both, and the same sort order | Fixed |

### Flows and features

| ID | Severity | Where | What was wrong | Fix | Status |
| --- | --- | --- | --- | --- | --- |
| B-01 | Medium | `static/js/app.js:186` | On text over 50,000 characters, Copy or Download right after typing gave the old result | Finish the pending update first | Fixed |
| B-02 | Medium | `static/js/app.js:386` | A file dropped outside the text box replaced the page, and the visitor's text was lost | A file can be dropped anywhere | Fixed |
| B-03 | Medium | `static/js/app.js:246` | Files saved as Windows-1252 (Notepad's ANSI) showed � for accents and curly quotes. UTF-16 is only read correctly by some browsers | Detect the encoding | Fixed |
| B-04 | Medium | `static/js/app.js:177`, `:227` | Clear, Paste and opening a file threw away the text with no way back | An Undo button | Fixed |
| B-05 | Medium | `static/js/theme.js:30` | If the scripts didn't load, every button and the submit button were hidden: a dead page | Fall back to the form that the server cleans, with a note that says so | Fixed |
| B-06 | Medium | `static/js/app.js:154` | Text typed before the script arrived, or restored by the browser on a reload, was still labelled "Example", and the next paste replaced it | Compare with the page's own example first | Fixed |
| B-07 | Medium | `tools/views.py:159` | Without JavaScript, each line break counted twice, so text within the limit was refused | Normalise line breaks before counting | Fixed |
| B-08 | Low | `templates/tools/tool.html:111` | Without JavaScript, a blank first line disappeared | Repeat the line break that browsers drop | Fixed |
| B-09 | Low | `static/js/app.js:177` | Cutting text at the limit could split an emoji, and Windows line breaks counted twice | Cut on a whole character, after normalising | Fixed |
| B-10 | Low | `static/js/app.js:241` | Opening two files quickly could show the first one | Only the last file counts | Fixed |
| B-11 | Low | `static/js/app.js:187` | "Paste some text first" was shown when the result was empty or refused as too long | Say the real reason | Fixed |
| B-12 | Low | `static/js/app.js:297` | The AI status stayed at "253 MB of 253 MB" for over a minute while the model started, and a lost connection showed "Failed to fetch" | "Getting the AI model ready…", and a plain message | Fixed |
| B-13 | Medium | `tools/views.py:151` | Without JavaScript, a post over 4 MB showed the browser's "connection reset" page 10 times out of 10 under Gunicorn, because the server answered without reading the post | Read the rest (up to 20 MB) before answering | Fixed: the message arrives 10 times out of 10 |

### Interface and accessibility

| ID | Severity | Where | What was wrong | Fix | Status |
| --- | --- | --- | --- | --- | --- |
| C-01 | Medium | `static/css/app.css:42`, `:70`, `:92` | Edges of checkboxes, lists and boxes had a contrast of 1.65:1 (light) and 1.87:1 (dark). WCAG 1.4.11 asks for 3:1 | A darker edge colour for controls | Fixed |
| C-02 | Medium | `static/css/app.css:475` | In Windows high contrast mode, ticked and empty checkboxes looked the same | Use the browser's own controls there | Fixed |
| C-03 | Low | `templates/tools/tool.html:131` | Screen readers read out the counts on every key | One announcement after a pause | Fixed |
| C-04 | Low | `templates/tools/tool.html:38` | Option hints were not connected to the controls | Put them on the controls | Fixed |
| C-05 | Low | `static/js/app.js:270` | Starting or stopping the AI dropped the keyboard focus | Move it between the two buttons | Fixed |
| C-06 | Low | `static/js/theme.js:23` | The phone's address bar kept the device's colour after switching theme | Update it with the theme | Fixed |

### Performance

| ID | Severity | Where | What was wrong | Fix | Status |
| --- | --- | --- | --- | --- | --- |
| D-01 | Medium | `tools/transforms.py`, `tools/tests/test_performance.py:40` | The phrase patterns tried every phrase at every character, so worst-case text took up to 1.3 s of processor time on the server, and the timing test failed on a busy PC | Skip straight to letters that can start a phrase. The test now measures processor time, so other programs can't fail it; the limit is unchanged | Fixed: all worst-case inputs together went from about 24 s to 8.5 s, and the slowest from 1.34 s to 0.8 s |

### SEO, security and setup

| ID | Severity | Where | What was wrong | Fix | Status |
| --- | --- | --- | --- | --- | --- |
| E-01 | Low | `templates/base.html:8` | The 404 page named the missing address as its canonical address | Leave it out there | Fixed |
| E-02 | Low | `templates/500.html:8` | The error page linked a stylesheet that browsers keep for a year, so it could look broken after a redesign | Use the versioned address | Fixed |
| E-03 | Low | `static/js/ai-worker.js:7` | The AI model was not pinned, so a change to someone else's repository would run on visitors' devices | Pin the commit | Fixed |
| E-04 | Low | `tools/middleware.py:14` | Two unknown names in the Permissions-Policy header put warnings in the console | Remove them | Fixed |
| E-05 | Low | `tidytext/settings.py:62`, `:150`, `gunicorn.conf.py:7` | A blank number in the environment stopped the app, and a `SITE_URL` without `https://` broke every canonical link | Use the default, and add `https://` | Fixed |
| E-06 | Medium | `Makefile:68`, `.env.example:1` | `make serve` failed without a key and on Windows, and nothing read `.env` although the file said so | Read `.env`, make a throwaway key, and use Django's server on Windows | Fixed |
| E-07 | Medium | `.github/workflows/ci.yml:27` | CI tested Python 3.13 only, while Vercel runs 3.12 and Docker 3.15 | Test all three | Fixed |
| E-08 | Low | `tests/e2e/flows.test.mjs:89` | The clipboard test failed on Windows, which returns different line breaks | Compare them as equal | Fixed |
| E-09 | Low | `README.md:64`, `:91`, `ROADMAP.md:6` | Old option names, "no web fonts" (there are two), wrong test counts and rule order | Correct them | Fixed |

### Checked, and left alone

| ID | Severity | What | Decision |
| --- | --- | --- | --- |
| F-01 | Low | The sitemap has no "last changed" dates | Won't fix: there are no true dates to give, and search engines ignore false ones |
| F-02 | Low | Removing punctuation turns "1,234.50" into "123450" | Won't fix: it is what the option says |
| F-03 | Low | The scripts are not minified | Won't fix: they are small when compressed, and a build step would cost more than it saves |
| F-04 | Low | Lighthouse on a simulated phone mostly fails on the PC used for this audit ("no navigation start"). The runs that finished scored 88 before, and 74 and 96 after, too uneven to compare | Measured directly instead, 15 loads each with the processor slowed 4 times: the page is blocked for 221 ms on the home page (265 before) and 206 ms on the paraphrasing page (191 before), so no real change. The longer phrase rules add about 45 ms of script time at that speed. Desktop still scores 100 |

## Missing features

**Necessary** (built): Undo after Clear, Paste and opening a file; reading Windows text files; a working page when the scripts fail; browser tests for the AI paraphraser.

**Recommended** (built, small): dropping a file anywhere; a check in CI that compares Python and JavaScript on random texts (`make compare`).

**Recommended** (proposals, not built):

| Proposal | Why | Effort |
| --- | --- | --- |
| Keep the text when switching tools | People lose their text when they open another tool. It needs the browser's storage, and the site promises "never stored", so this is the owner's decision | Half a day |
| Join lines without merging lists | Bullets and numbered lists in a PDF are joined into one paragraph today | 1 to 2 days, in both languages |
| Whole-word and any-capitals options for find and replace | The most common need after plain replace | 1 day |
| Natural sorting | "Item 2" before "Item 10" | Half a day |
| Work offline after the first visit | Cleaning already works offline once the page is open | 1 day |
| Word counts for Chinese and Japanese | They have no spaces, so a paragraph counts as one word | 1 day |
| Cookie choice for Google Analytics | Analytics is on for the live site and sets cookies. Visitors from the EU and UK may need to agree first | 1 day, after a decision |
| Licence review of the AI model | Its OpenRAIL licence has rules about showing its terms and labelling machine-written text (already in `ROADMAP.md`) | Needs a lawyer |
