// The sums and the words for how much was used, without a server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles: [{ text }] } = await build({ entryPoints: ["src/limits.ts"], bundle: true, format: "esm", write: false });
const { amount, checked, current, first, limitOf, mostOf, near, reached, share, spanOf } = await import(`data:text/javascript,${encodeURIComponent(text)}`);
const NOW = Date.UTC(2027, 0, 31, 23, 30);
const use = (day, month = {}) => ({ turn: 1, spans: [["day", day], ["month", month]].map(([per, s]) => { const { start, ends } = spanOf(per, NOW); return { per, starts: start, ends, answers: 0, tokens: 0, cost: 0, ...s }; }) });

test("hours, days and months begin where they do by UTC", () => {
  const iso = ({ start, ends }) => [start, ends].map((t) => new Date(t).toISOString().slice(0, 16));
  assert.deepEqual(iso(spanOf("hour", NOW)), ["2027-01-31T23:00", "2027-02-01T00:00"]);
  assert.deepEqual(iso(spanOf("day", NOW)), ["2027-01-31T00:00", "2027-02-01T00:00"]);
  assert.deepEqual(iso(spanOf("month", Date.UTC(2026, 11, 5))), ["2026-12-01T00:00", "2027-01-01T00:00"]);
});

test("a mistake in a limit is an error and not no limit", () => {
  assert.deepEqual(checked(null), []); assert.deepEqual(checked({ per: "day", answers: 0 }), [{ per: "day", answers: 0 }]);
  for (const wrong of [{ per: "day", cost: NaN }, { per: "day", tokens: "5" }, { per: "day", answers: -1 }, { per: "week", answers: 1 }, { per: "day" }, { answers: 1 }, { per: "day", cost: null }]) assert.throws(() => checked(wrong), /limits: /, JSON.stringify(wrong));
  assert.deepEqual(mostOf([{ per: "day", answers: 5 }, { per: "day", answers: 3, cost: 1 }, { per: "month", cost: 9 }], "day"), { answers: 3, cost: 1 });
});

test("near comes before reached, the longest one counts, and a day that is over doesn't", () => {
  const day = (answers) => use({ answers, most: { answers: 10 } });
  assert.equal(near(day(7), NOW), null); assert.ok(near(day(8), NOW)); assert.equal(reached(day(9), undefined, NOW), null); assert.ok(reached(day(10), undefined, NOW));
  const both = use({ answers: 10, most: { answers: 10 } }, { cost: 20, most: { cost: 20 } });
  assert.equal(limitOf(reached({ ...both, spans: both.spans.map((s) => (s.per === "month" ? { ...s, ends: s.ends + 1 } : s)) }, undefined, NOW)), "The limit of $20.00 a month");
  assert.equal(reached(both, ["tokens"], NOW), null);
  assert.equal(reached(day(10), undefined, Date.UTC(2027, 1, 1)), null);
  assert.deepEqual(current(day(10), Date.UTC(2027, 1, 1, 5)).spans.map((s) => [s.answers, new Date(s.ends).getUTCDate()]), [[0, 2], [0, 1]]);
});

test("amounts are said as people say them", () => {
  assert.deepEqual([amount("answers", 1), amount("answers", 1200), amount("tokens", 2500), amount("tokens", 340_400), amount("tokens", 999_900), amount("tokens", 12_300_000), amount("cost", 1.2), amount("cost", 0.001), amount("cost", 0)], ["1 answer", "1200 answers", "2.5K tokens", "340K tokens", "1.0M tokens", "12M tokens", "$1.20", "$0.01", "$0.00"]);
  const u = use({ answers: 3, tokens: 90_000, cost: 0.5, most: { answers: 10, tokens: 100_000, cost: 1 } });
  assert.deepEqual(["answers", "tokens", "cost"].map((k) => share(u.spans[0], k)), ["3 of 10 answers", "90K of 100K tokens", "$0.50 of $1.00"]);
  assert.equal(first(u).kind, "tokens"); assert.equal(first(use({ answers: 3 })).kind, "answers");
});
