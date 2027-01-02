// The parts of speaking and reading aloud that need no page: pieces of text, and the sound that goes to a service.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const { outputFiles: [{ text }] } = await build({ entryPoints: ["src/ui/voice.ts"], bundle: true, format: "esm", write: false });
const { aloud, joined, pieces, wav, Mouth } = await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`);

test("words are put together as the language has it", () => {
  for (const [a, b, is] of [["", "hello", "hello"], ["hello", "there", "hello there"], ["hello ", "there", "hello there"], ["hello", " there", "hello there"], ["hello", ", you", "hello, you"], ["say (", "no", "say (no"], ["你好", "世界", "你好世界"], ["สวัสดี", "ครับ", "สวัสดีครับ"], ["één", "twee", "één twee"]]) assert.equal(joined(a, b), is);
});

test("an answer is read block by block, without its code", () => {
  const { document } = new JSDOM(`<div class="words ui-prose"><h2>Plan</h2><p>Ask <b>Priya</b>
    first.</p><ol><li>Venue<ul><li>Price</li></ul></li><li><p>Printing</p></li></ol><div class="code"><header>js</header><pre>let x</pre></div><div class="table"><table><thead><tr><th>Chat</th><th>State</th></tr></thead><tbody><tr><td>Venue</td><td>done</td></tr></tbody></table></div><hr><blockquote><p>Said</p></blockquote></div>`).window;
  assert.deepEqual(aloud(document.querySelector(".words")), ["Plan", "Ask Priya first.", "Venue", "Price", "Printing", "Chat, State", "Venue, done", "Said"]);
});

test("nothing is left out of a long one, and no piece is too long", () => {
  const long = `${"A sentence that says something. ".repeat(20)}${"word ".repeat(200)}${"x".repeat(500)}`, all = pieces([long, "Short."]);
  assert.ok(all.every((p) => p.length <= 220 && p));
  assert.equal(all.join("").replace(/\s/g, ""), `${long}Short.`.replace(/\s/g, ""));
  assert.equal(all.at(-1), "Short.");
});

test("a recording is a WAV of one channel at 16 kHz", async () => {
  const data = new DataView(await wav(new Float32Array([0, 1, -1, 2])).arrayBuffer());
  assert.deepEqual([data.byteLength, data.getUint32(4, true), data.getUint16(22, true), data.getUint32(24, true), data.getUint32(40, true)], [52, 44, 1, 16_000, 8]);
  assert.deepEqual([0, 1, 2, 3].map((i) => data.getInt16(44 + i * 2, true)), [0, 32767, -32767, 32767]);
});

test("only voices of this device read, the nearest first", () => {
  const voice = (name, lang, localService = true, more) => ({ name, lang, localService, default: false, ...more }), says = (voices, language) => { globalThis.speechSynthesis = { getVoices: () => voices }; return new Mouth().voice(language)?.name ?? null; };
  assert.equal(says([voice("Far", "en-ZA", false)], "en-ZA"), null);
  assert.equal(says([voice("US", "en-US", true, { default: true }), voice("ZA", "en_ZA"), voice("Filipino", "fil-PH")], "en-ZA"), "ZA");
  assert.equal(says([voice("GB", "en-GB"), voice("US", "en-US", true, { default: true })], "en-ZA"), "US");
  assert.equal(says([voice("Filipino", "fil-PH")], "fi-FI"), null);
});
