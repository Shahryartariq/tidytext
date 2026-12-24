// Checks the browser implementation against the same cases as the Python tests.
// Run with: make test-js  (or: node --test tests/js/)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { apply, details, stats } from "../../static/js/transforms.js";

const load = (name) => JSON.parse(readFileSync(new URL(`../../tools/tests/${name}`, import.meta.url), "utf8"));
const run = (c) =>
  apply(c.input, {
    lineBreaks: c.options.line_breaks,
    textCase: c.options.case,
    flags: c.options.flags ?? [],
    sort: c.options.sort,
    find: c.options.find,
    replace: c.options.replace,
  });

// Expected results written by hand, never generated.
for (const c of load("expected_cases.json")) test(c.name, () => assert.equal(run(c), c.expected));

for (const c of load("cases.json")) {
  test(c.name, () => {
    const output = run(c);
    assert.equal(output, c.expected);
    assert.deepEqual(stats(output), c.stats);
    assert.deepEqual(details(output), c.details);
  });
}
