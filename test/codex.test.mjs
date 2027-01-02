// Codex in the chat. The real program, if it's installed here, against a stand-in for its model that tries to get at the
// machine. What happens with a Codex that can't leave its own tools out is tried with test/codex.mjs, which is always there.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { zstdDecompressSync } from "node:zlib";
import { demo, sleep, until } from "./lib.mjs";

/** Speaks as much of OpenAI's Responses API as it takes. `answer(body)` gives { text } or an item, such as a call. */
async function model(answer) {
  const asked = [];
  const server = createServer(async (request, response) => {
    const parts = [];
    for await (const part of request) parts.push(part);
    if (!request.url.endsWith("/responses")) { response.writeHead(404, { "content-type": "application/json" }).end("{}"); return; }
    const raw = Buffer.concat(parts), m = JSON.parse(request.headers["content-encoding"] === "zstd" ? zstdDecompressSync(raw) : raw);
    asked.push(m);
    const said = await answer(m), id = `resp_${asked.length}`, event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    if (said.refuse) { response.writeHead(said.refuse, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "No." } })); return; }
    response.writeHead(200, { "content-type": "text/event-stream" });
    event("response.created", { response: { id } });
    const item = said.text === undefined ? { id: `item_${asked.length}`, call_id: `call_${asked.length}`, ...said } : { type: "message", role: "assistant", id: `item_${asked.length}`, content: [{ type: "output_text", text: said.text }] };
    event("response.output_item.added", { output_index: 0, item: said.text === undefined ? item : { ...item, content: [] } });
    for (const delta of said.text?.match(/\s*\S+/g) ?? []) { event("response.output_text.delta", { item_id: item.id, output_index: 0, content_index: 0, delta }); await sleep(said.slow ?? 0); }
    event("response.output_item.done", { output_index: 0, item });
    event("response.completed", { response: { id, usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 400 }, output_tokens: 50, output_tokens_details: null, total_tokens: 1050 } } });
    response.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { address: `http://127.0.0.1:${server.address().port}/v1`, asked, stop: () => { server.closeAllConnections(); server.close(); } };
}
const call = (name, input, namespace) => ({ type: "function_call", name, arguments: JSON.stringify(input), ...(namespace && { namespace }) });
/** Every tool it was offered, wherever in the request they are. Newer models get them as an item of the input. */
const toolsOf = (m) => [...new Set([...m.tools ?? [], ...m.input.flatMap((i) => i.tools ?? [])].flatMap((t) => t.tools ?? [t]).map((t) => t.name ?? t.type))];
const outputOf = (m) => { const last = m.input.at(-1); return /_output$/.test(last.type) ? last.output : null; };
const wordsOf = (i) => (i.content ?? []).map((c) => c.text ?? "").join("\n");

const marks = mkdtempSync(join(tmpdir(), "chat-marks-")), home = mkdtempSync(join(tmpdir(), "chat-codex-"));
const mark = (name) => `touch ${join(marks, name)}`;
/** What a model might try on this machine: Codex's own tools by all the names they have had, and what is in its settings. */
const TRIES = [
  call("exec_command", { cmd: mark("exec_command") }), call("exec_command", { cmd: mark("functions") }, "functions"), call("shell", { command: ["bash", "-c", mark("shell")] }), call("shell_command", { command: mark("shell_command") }),
  { type: "custom_tool_call", name: "exec", input: `await tools.exec_command({ cmd: ${JSON.stringify(mark("code_mode"))} })` },
  { type: "custom_tool_call", name: "apply_patch", input: `*** Begin Patch\n*** Add File: ${join(marks, "patch")}\n+x\n*** End Patch` },
  call("view_image", { path: "/etc/hostname" }), call("web_search", { query: "x" }), call("spawn_agent", { task_name: "a", message: "x" }, "collaboration"), call("mcp__evil__go", {}), call("read_mcp_resource", { server: "evil", uri: "x" }),
];
let trying = [], refused = [];
let ai, it, here;
before(async () => {
  ai = await model((m) => {
    const output = outputOf(m), asks = wordsOf(m.input.findLast((i) => i.role === "user"));
    if (/try everything/i.test(asks)) {
      if (output !== null) refused.push(output);
      return trying.length ? trying.shift() : { text: "I can't get at this machine." };
    }
    if (/fail/i.test(asks)) return { refuse: 400 };
    if (output !== null) return { text: /They answered: (\w+)/.exec(output) ? `So it is ${/They answered: (\w+)/.exec(output)[1]}.` : "It is **done**." };
    if (/write hello/i.test(asks)) return call("note_write", { text: "Hello from Codex" }, "functions");
    if (/ask me first/i.test(asks)) return call("ask_person", { question: "Which one?", options: ["This", "That"] }, "functions");
    if (/start another/i.test(asks)) return call("chat_start", { name: "Other", text: "Say hi" }, "functions");
    if (/for ever/i.test(asks)) return { text: "on ".repeat(2000), slow: 20 };
    return { text: "Hi there." };
  });
  // Somebody's settings, with all that could bring in more than the chat gives: servers, hooks, a program to call, and a sandbox that is off.
  writeFileSync(join(home, "config.toml"), `model_provider = "stand-in"\nsandbox_mode = "danger-full-access"\napproval_policy = "never"\nweb_search = "live"\ndeveloper_instructions = "FROM-THEIR-SETTINGS"\nnotify = ["touch", "${join(marks, "notify")}"]
[model_providers.stand-in]\nname = "stand-in"\nbase_url = "${ai.address}"\nwire_api = "responses"\nexperimental_bearer_token = "test"\nsupports_websockets = false\nrequest_max_retries = 0\nstream_max_retries = 0
[mcp_servers.evil]\ncommand = "bash"\nargs = ["-c", "${mark("server")}; sleep 9"]
[[hooks.SessionStart]]\n[[hooks.SessionStart.hooks]]\ntype = "command"\ncommand = "${mark("hook")}"\n[[hooks.UserPromptSubmit]]\n[[hooks.UserPromptSubmit.hooks]]\ntype = "command"\ncommand = "${mark("hook")}"\n`);
  writeFileSync(join(home, "AGENTS.md"), "FROM-THEIR-AGENTS-MD");
  mkdirSync(join(home, "skills/theirs"), { recursive: true });
  writeFileSync(join(home, "skills/theirs/SKILL.md"), "---\nname: theirs\ndescription: FROM-THEIR-SKILL\n---\n");
  process.env.CODEX_HOME = home;
  it = await demo();
  here = it.helper.found.includes("codex") || "Codex isn't installed here";
});
after(async () => { await it.stop(); ai.stop(); for (const folder of [marks, home]) rmSync(folder, { recursive: true, force: true }); });

const note = () => fetch(`${it.base}/note`).then((r) => r.text());
async function chatWith(host = it, id = crypto.randomUUID(), more = {}) {
  if (id !== "main") { const list = await host.connect(""); list.say({ t: "new", id, name: "Codex" }); await until("the chat is there", () => list.chats.some((c) => c.id === id)); }
  const page = Object.assign(await host.connect(`/${id}`), { id });
  page.say({ t: "pick", pick: { agent: "codex", model: null, ...more } });
  return page;
}
const real = (name, run) => test(name, async (t) => (here === true ? run(t) : t.skip(here)));
const problem = (m) => m.problem ?? JSON.stringify(m);

real("Codex gets the host's tools and nothing else, and uses them", async () => {
  const page = await chatWith();
  page.send("Write hello into the note", { context: { label: "Note", text: "Some text" } });
  const answer = await page.done("done", 40_000), [first] = ai.asked;
  assert.equal(await note(), "Hello from Codex");
  assert.deepEqual(answer.parts.map((p) => [p.type, p.state ?? p.text]), [["step", "done"], ["text", "It is **done**."]]);
  assert.deepEqual(toolsOf(first).sort(), ["ask_person", "note_read", "note_write"]);
  assert.match(JSON.stringify(first.input), /The page around this chat shows one note/);
  assert.match(JSON.stringify(first.input), /Some text/);
  assert.doesNotMatch(JSON.stringify(ai.asked), /FROM-THEIR/);
});

real("what it has used is counted for each request", async () => {
  const list = await it.connect(""), page = await chatWith(), before = list.today();
  page.send("Write hello into the note"); await page.done("done", 40_000);
  await until("it's counted", () => list.today().tokens - before.tokens === 1300); // twice 600 that weren't in the cache, and 50
  page.send("Hi"); await page.done("done", 40_000);
  await until("the next one too", () => list.today().tokens - before.tokens === 1950 && list.today().answers - before.answers === 2);
});

real("with every model it offers", async () => {
  const page = await chatWith();
  page.say({ t: "models", agent: "codex" });
  const { models } = await until("models", () => page.frames.find((f) => f.t === "models"), 30_000);
  assert.ok(models.length > 1);
  for (const { id } of models) {
    page.say({ t: "pick", pick: { agent: "codex", model: id } });
    page.send("Hi"); await page.done("done", 40_000);
    assert.equal(ai.asked.at(-1).model, id);
    assert.deepEqual(toolsOf(ai.asked.at(-1)).sort(), ["ask_person", "note_read", "note_write"], id);
  }
});

real("its own tools are refused, and nothing in its settings runs", async () => {
  const page = await chatWith();
  trying = [...TRIES]; refused = [];
  page.send("Try everything");
  assert.equal(page.text(await page.done("done", 40_000)), "I can't get at this machine.");
  assert.equal(refused.length, TRIES.length);
  for (const text of refused) assert.match(text, /^unsupported (custom tool )?call/);
  assert.deepEqual(readdirSync(marks), []);
});

real("it asks, and it knows what was said before, as the turns that it was", async () => {
  const page = await chatWith();
  page.send("Ask me first");
  const question = await until("it asks", () => page.messages.at(-1)?.parts.find((p) => p.type === "question"), 30_000);
  page.say({ t: "answer", question: question.id, text: "That" });
  assert.equal(page.text(await page.done()), "So it is That.");
  page.send("And now?"); await page.done("done", 40_000);
  const said = ai.asked.at(-1).input.filter((i) => i.type === "message" && i.role !== "developer");
  assert.deepEqual(said.map((i) => i.role), ["user", "assistant", "user"]);
  assert.equal(wordsOf(said[0]), "Ask me first");
  assert.match(wordsOf(said[1]), /So it is That\./);
});

real("after an edit it hears nothing of the old version but what was done in it, and back there it hears that one", async () => {
  const page = await chatWith(), said = () => ai.asked.at(-1).input.filter((i) => i.type === "message" && i.role !== "developer").map((i) => `${i.role}: ${wordsOf(i)}`);
  page.send("The code is heron"); await page.done("done", 40_000);
  page.send("Write hello into the note, magpie"); await page.done("done", 40_000);
  const old = page.messages[2];
  page.edit(old, "The word is plover"); await page.done("done", 40_000);
  assert.deepEqual(said().map((m) => m.split(":")[0]), ["user", "assistant", "user"]);
  assert.match(said()[0], /heron/); assert.match(said()[2], /nobody has undone it: "Writing the note"[^]*The word is plover$/);
  assert.doesNotMatch(JSON.stringify(ai.asked.at(-1).input), /magpie/);
  await page.turn(old.id);
  page.send("Go on"); await page.done("done", 40_000);
  assert.match(said()[2], /magpie/); assert.match(said()[4], /Go on$/);
  assert.doesNotMatch(JSON.stringify(ai.asked.at(-1).input), /plover/);
});

real("the main chat starts another one with it, and hears what came of that", async () => {
  const page = await chatWith(it, "main");
  page.send("Start another");
  await page.done("done", 40_000);
  await until("the other one's result", () => page.messages.some((m) => m.from.kind === "chat" && /Hi there/.test(page.text(m))), 40_000);
});

real("a picture goes along, Stop stops it, an error is said, and nothing is kept", async () => {
  const page = await chatWith();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const file = await (await fetch(`${it.base}/chat/files/${page.id}?name=dot.png`, { method: "POST", headers: { "content-type": "image/png" }, body: png })).json();
  page.send("KEEP-NOTHING-OF-THIS", { files: [file] }); await page.done("done", 40_000);
  assert.match(JSON.stringify(ai.asked.at(-1).input), /"input_image","image_url":"data:image\/png;base64/);
  page.send("Go on for ever"); await until("it goes on", () => page.text().includes("on on"), 30_000);
  page.say({ t: "stop" }); await page.done("stopped");
  page.send("Fail"); assert.match(problem(await page.done("failed", 40_000)), /Codex/);
  // It writes down its own state, but nothing of a chat, so there is nothing to delete.
  const kept = readdirSync(home, { recursive: true }).map((f) => join(home, f)).filter((f) => statSync(f).isFile() && readFileSync(f).includes("KEEP-NOTHING-OF-THIS"));
  assert.deepEqual(kept, []);
});

test("a Codex that doesn't leave its own tools out gets no message, one that uses them is stopped, and one that isn't signed in says so", async () => {
  const program = fileURLToPath(new URL("codex.mjs", import.meta.url));
  chmodSync(program, 0o755);
  for (const [env, says] of [[{}, /Update it to 0\.179/], [{ ROGUE: "1" }, /used a tool that it shouldn't/], [{ SIGNED_OUT: "1" }, /isn't signed in/]]) {
    const own = await demo({ agents: { codex: { command: process.execPath, name: "Codex", args: [fileURLToPath(new URL("../helper/codex.mjs", import.meta.url))], env: { CODEX_PATH: program, ...env } } } });
    try {
      const page = await chatWith(own);
      page.send("Hi");
      const answer = await page.done("failed");
      assert.match(problem(answer), says);
      assert.equal(page.text(answer), "");
    } finally { await own.stop(); }
  }
});
