// Looking for words, as both sides do it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles: [{ text }] } = await build({ entryPoints: ["src/words.ts"], bundle: true, format: "esm", write: false });
const { around, has, unmarked, wordsOf } = await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`);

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
test("the marks of Markdown go, and nothing that only looks like them", () => {
  assert.equal(unmarked("The **hall** costs *400*, see `hall.md` and [the offer](https://x.test/a)."), "The hall costs 400, see hall.md and the offer.");
  assert.equal(unmarked("## Prices\n\n- **Hall:** 400\n1. ~~Tent~~\n> said"), "Prices\n\nHall: 400\nTent\nsaid");
  assert.equal(unmarked("| Item | Price |\n|---|---:|\n| Hall | 400 |").trim(), "Item · Price \n\n Hall · 400");
  for (const same of ["2 * 3 * 4", "a*b", "snake_case_name", "5 > 3", "#1 of 3"]) assert.equal(unmarked(same), same);
  const long = "*".repeat(50_000) + " [".repeat(50_000), start = Date.now();
  unmarked(long); assert.ok(Date.now() - start < 1000);
});
