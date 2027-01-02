// The plugin for whatever speaks OpenAI's chat completions, against a stand-in for that.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { demo, until } from "./lib.mjs";

const asked = [];
/** A server that refuses what it doesn't know. */
let strict = false;
let it, server;
before(async () => {
  server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    if (request.headers.authorization !== "Bearer sk-right") return response.writeHead(401).end("{}");
    const m = JSON.parse(body), did = m.messages.at(-1).role === "tool";
    asked.push(m);
    if (strict && m.stream_options) return response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "stream_options: unknown field" } }));
    response.writeHead(200, { "content-type": "text/event-stream" });
    const say = (delta, finish_reason = null) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    if (did) { say({ content: "It's " }); say({ content: "written." }); say({}, "stop"); }
    else { say({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "note_write", arguments: '{"text":' } }] }); say({ tool_calls: [{ index: 0, function: { arguments: '"From completions"}' } }] }); say({}, "tool_calls"); }
    if (m.stream_options?.include_usage) response.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1000, prompt_tokens_details: { cached_tokens: 400 }, completion_tokens: 50, total_tokens: 1050, cost: 0.01 } })}\n\n`);
    response.end("data: [DONE]\n\n");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  it = await demo({ vars: { CHAT_AGENT: "openai", OPENAI_API_KEY: "sk-right", OPENAI_MODEL: "some-model", OPENAI_BASE_URL: `http://127.0.0.1:${server.address().port}/v1` } });
});
after(async () => { await it.stop(); server.close(); });

test("it calls the host's tools and says what came of it", async () => {
  const page = await it.connect("/main");
  page.send("Write it");
  const answer = await page.done();
  assert.equal(await fetch(`${it.base}/note`).then((r) => r.text()), "From completions");
  assert.equal(page.text(answer), "It's written.");
  assert.equal(asked[0].model, "some-model");
  assert.ok(asked[0].tools.some((t) => t.function.name === "chat_start"), "it's the main chat, so it can start others");
});

test("what each request has used is counted, with what it says it cost, and guessed where a server doesn't say", async () => {
  const list = await it.connect(""), page = await it.connect("/main"), before = list.today();
  page.send("Write it again"); await page.done();
  await until("it's counted", () => list.today().tokens - before.tokens === 1300); // twice 600 that weren't in the cache, and 50
  assert.ok(Math.abs(list.today().cost - before.cost - 0.02) < 1e-9);
  strict = true;
  page.send("And again"); await page.done();
  assert.equal(asked.at(-1).stream_options, undefined);
  await until("a guess", () => list.today().answers - before.answers === 2 && list.today().tokens - before.tokens > 1400);
  assert.ok(Math.abs(list.today().cost - before.cost - 0.02) < 1e-9, "nobody knows what that cost");
});
