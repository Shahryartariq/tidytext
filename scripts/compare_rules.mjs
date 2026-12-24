// Checks that JavaScript cleans random texts the way Python does. Reads scripts/random_cases.py
// from standard input:  make compare
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { apply, details, stats } from "../static/js/transforms.js";

const cases = JSON.parse(readFileSync(0, "utf8"));
const different = cases.flatMap(({ input, options, expected }) => {
  let result;
  try {
    const output = apply(input, options);
    result = { output, stats: stats(output), details: details(output) };
  } catch (error) {
    result = { error: String(error) };
  }
  return isDeepStrictEqual(result, expected) ? [] : [{ input, options, python: expected, javascript: result }];
});
different.sort((a, b) => a.input.length - b.input.length);
for (const item of different.slice(0, 5)) console.log(JSON.stringify(item, null, 2));
console.log(`${different.length} differences in ${cases.length} random texts`);
process.exitCode = different.length || !cases.length ? 1 : 0;
