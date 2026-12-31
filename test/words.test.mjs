// Looking for words, as both sides do it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles: [{ text }] } = await build({ entryPoints: ["src/words.ts"], bundle: true, format: "esm", write: false });
const { around, has, wordsOf } = await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`);

test("every word has to be there, and capitals and accents don't count", () => {
  assert.ok(has("The café in KOÖRDINASIE street", wordsOf("cafe koordinasie")));
  assert.ok(!has("The café", wordsOf("cafe street")));
  assert.ok(!has("anything", wordsOf("   ")));
  assert.deepEqual(wordsOf("Hall  hall HALL"), ["hall"]);
});
test("a piece of the text has the words marked, wherever they are", () => {
  assert.deepEqual(around("The hall costs 400", wordsOf("HALL")), ["The ", "hall", " costs 400"]);
  assert.deepEqual(around("Café, cafe\u0301", wordsOf("cafe")).filter((_, i) => i % 2).map((t) => t.normalize("NFC")), ["Café", "café"]);
  const long = around(`${"word ".repeat(200)}needle ${"more ".repeat(200)}`, ["needle"]);
  assert.equal(long[1], "needle");
  assert.match(long[0], /^…word/); assert.match(long[2], /…$/);
  assert.ok(long.join("").length < 200);
});
test("nothing gets lost or cut in half, whatever is in the text", () => {
  for (const s of ["👩‍👩‍👧 needle 👍🏽", "İstanbul needle ﬁne ß", `${"👍".repeat(300)}needle${"👍".repeat(300)}`, "a needle needle", "e\u0301e\u0301 needle"]) {
    const pieces = around(s, ["needle"]);
    assert.equal(pieces[1], "needle", s);
    assert.ok(pieces.join("").isWellFormed(), s);
    if (s.length < 100) assert.equal(pieces.join(""), s);
  }
});
