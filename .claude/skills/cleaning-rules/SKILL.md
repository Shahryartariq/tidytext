---
name: cleaning-rules
description: Steps for adding, changing or fixing any TidyText cleaning rule or tool, such as a grammar fix, a paraphrase, a humanizer phrase, invisible characters, spaces, quotes, HTML removal, sorting or letter case. Use it whenever tools/transforms.py or static/js/transforms.js changes, when text comes out wrong, or when a new tool page is wanted, even for a one-word rule.
---

# Changing a cleaning rule

Every rule exists twice: in `static/js/transforms.js`, which most visitors run in their browser, and in `tools/transforms.py`, which serves visitors without JavaScript. A visitor must get the same text from both, so a change is finished only when both files have it.

## Steps

1. Write the expected result by hand in `tools/tests/expected_cases.json`, before touching a rule. Add a case for the text that must change, and one for similar text that must stay. Run `make test` and see both languages fail for the right reason.
2. Change `tools/transforms.py`.
3. Make the same change in `static/js/transforms.js`, with the same table entries in the same order.
4. For a new phrase in a rule table, add a line `<phrase> word` to the matching "covers every" case in `scripts/case_inputs.json`. A test fails until every phrase is there.
5. Run `make cases` and read the whole diff of `tools/tests/cases.json`. That file is written by the Python code, so it records mistakes as faithfully as fixes.
6. Run `make test` and `make compare`. The comparison runs thousands of random texts through both languages and prints the shortest ones that differ.
7. Add the change to `CHANGELOG.md` if a visitor can see it.

## What usually goes wrong

- **A phrase rule reads only its own words.** "purchase" to "buy" is right in "to purchase it" and wrong in "your purchase". Say the phrase in five sentences first. If one breaks, match a neighbouring word too, or add the exception to the `*_KEEP` list.
- **"a" and "an".** If the new word starts with another sound, add the article to the rule ("a very good" to "an excellent").
- **Letters and spaces mean different things in the two languages.** `\s`, `\w`, `strip()`, `trim()` and the `i` flag do not match the same characters. Use the shared constants at the top of each file (`WHITESPACE`, `LETTER` or `_LETTER`) and the phrase builders.
- **Slow patterns.** One request can carry 200,000 characters, so a pattern must not rescan the same text from every position. Keep unbounded repeats apart, or start the match with a fixed character. If a pattern has a new shape, add a hostile text to `tools/tests/worst_case_inputs.json`.
- **Order matters.** `apply()` runs the steps in the same fixed order in both files. For example, split words are rejoined before invisible characters go, because a soft hyphen at a line end marks a split word.

## A new tool page

Add a `Tool(...)` to `tools/catalog.py` with its own title, description, example and questions. The page, sitemap entry, tool list and structured data follow from it. The example must show the tool doing something.
