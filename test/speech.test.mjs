// A service for speech behind the chat: what it gets, and what people hear when it doesn't work.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { demo } from "./lib.mjs";

const asked = [];
let it, service, answer = { status: 200, body: { text: " Book the band. " } };
before(async () => {
  service = createServer(async (request, response) => {
    const parts = [];
    for await (const part of request) parts.push(part);
    const form = await new Response(Buffer.concat(parts), { headers: { "content-type": request.headers["content-type"] } }).formData();
    asked.push({ path: request.url, key: request.headers.authorization, file: new Uint8Array(await form.get("file").arrayBuffer()), ...Object.fromEntries([...form].filter(([k]) => k !== "file")) });
    response.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body));
  });
  await new Promise((r) => service.listen(0, "127.0.0.1", r));
  it = await demo({ vars: { CHAT_AGENT: "scripted", SPEECH_BASE_URL: `http://127.0.0.1:${service.address().port}/v1/`, SPEECH_API_KEY: "sk-speech" } });
});
after(async () => { await it.stop(); service.close(); });

const sound = new Uint8Array(4000); sound.set(new TextEncoder().encode("RIFF"));
const post = (body, { language = "en-ZA", ...headers } = {}) => fetch(`${it.base}/chat/speech?language=${encodeURIComponent(language)}`, { method: "POST", body, headers: { "content-type": "audio/wav", ...headers } });

test("the page hears where sound goes, and gets the words", async () => {
  assert.deepEqual(await (await fetch(`${it.base}/chat/speech`)).json(), { service: { label: `127.0.0.1:${service.address().port}` } });
  const response = await post(sound);
  assert.deepEqual([response.status, await response.json()], [200, { text: "Book the band." }]);
  const { file, ...rest } = asked.at(-1);
  assert.deepEqual(rest, { path: "/v1/audio/transcriptions", key: "Bearer sk-speech", model: "whisper-1", response_format: "json", language: "en" });
  assert.deepEqual(file, sound);
  await post(sound, { language: "x y" });
  assert.equal(asked.at(-1).language, undefined);
});

test("what isn't a recording of somebody here never gets to the service", async () => {
  const before = asked.length;
  assert.equal((await post("hello")).status, 400);
  assert.equal((await post(new Uint8Array(10 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await post(sound, { origin: "https://elsewhere.example" })).status, 403);
  assert.equal(asked.length, before);
});

test("when it fails, people hear why, and never the key", async () => {
  for (const [status, says] of [[401, /doesn't take the key/], [404, /SPEECH_MODEL/], [429, /enough for now/], [500, /couldn't do it \(500\)/]]) {
    answer = { status, body: { error: { message: "no: sk-speech" } } };
    const response = await post(sound), { text } = await response.json();
    assert.equal(response.status, 502); assert.match(text, says); assert.doesNotMatch(text, /sk-/);
  }
  answer = { status: 200, body: {} };
  assert.match((await (await post(sound)).json()).text, /no words/);
});

test("a key for answers doesn't send sound anywhere", async () => {
  const other = await demo({ vars: { CHAT_AGENT: "scripted", OPENAI_API_KEY: "sk-answers", OPENAI_BASE_URL: "http://127.0.0.1:9/v1" } });
  try {
    assert.deepEqual(await (await fetch(`${other.base}/chat/speech`)).json(), { service: null });
    assert.equal((await fetch(`${other.base}/chat/speech`, { method: "POST", body: sound })).status, 404);
  } finally { await other.stop(); }
});
