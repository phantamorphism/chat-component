// Starts the demo for a test, on a port and with data of its own, with a stand-in for the model behind it.
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { leashed, startHelper } from "../helper/helper.mjs";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(what, test, ms = 15_000) {
  for (const end = Date.now() + ms; ;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw new Error(`this didn't happen: ${what}`);
    await sleep(40);
  }
}
const freePort = () => new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });

/** Speaks as much of Anthropic's API as it takes. `answer(body)` gives { text } or { tool, input } for a request, and with `read` and `wrote` how many tokens that was. `refuse`: a status instead. */
export async function model(answer) {
  const asked = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const path = request.url.split("?")[0];
    if (path === "/v1/models") { response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ type: "model", id: "claude-test-1", display_name: "Test 1", created_at: "2026-01-01T00:00:00Z" }], has_more: false, first_id: null, last_id: null })); return; }
    if (path !== "/v1/messages") { response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "no" } })); return; }
    const m = JSON.parse(body);
    asked.push(m);
    const said = await answer(m), block = said.tool ? { type: "tool_use", id: `toolu_${asked.length}`, name: said.tool, input: {} } : { type: "text", text: "" };
    if (said.refuse) { response.writeHead(said.refuse, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "No." } })); return; }
    if (!m.stream) { response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: m.model, content: [{ type: "text", text: said.text ?? "ok" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })); return; }
    response.writeHead(200, { "content-type": "text/event-stream" });
    const event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    event("message_start", { message: { id: `msg_${asked.length}`, type: "message", role: "assistant", model: m.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: said.read ?? 1, output_tokens: 1 } } });
    event("content_block_start", { index: 0, content_block: block });
    for (const piece of said.tool ? [JSON.stringify(said.input)] : said.text.match(/\s*\S+/g) ?? [""]) { event("content_block_delta", { index: 0, delta: said.tool ? { type: "input_json_delta", partial_json: piece } : { type: "text_delta", text: piece } }); await sleep(said.slow ?? 0); }
    event("content_block_stop", { index: 0 });
    event("message_delta", { delta: { stop_reason: said.stop ?? (said.tool ? "tool_use" : "end_turn"), stop_sequence: null }, usage: { output_tokens: said.wrote ?? 5 } });
    event("message_stop", {});
    response.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { address: `http://127.0.0.1:${server.address().port}`, asked, stop: () => { server.closeAllConnections(); server.close(); } };
}

/** main: another host than the demo, in test/. data: a folder with chats that are there already. */
export async function demo({ vars = {}, agents, main, data = mkdtempSync(join(tmpdir(), "chat-test-")) } = {}) {
  const port = await freePort(), inspector = await freePort(), base = `http://localhost:${port}`, secret = randomBytes(32).toString("hex");
  const helper = await startHelper({ secret, agents, home: join(data, "home") });
  const all = { CHAT_HELPER: helper.address, CHAT_HELPER_SECRET: secret, ...vars };
  let server;
  const start = async () => {
    server = leashed(process.execPath, [fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url)), "dev", ...(main ? [main] : []), "--show-interactive-dev-session=false", "--log-level", process.env.VERBOSE ? "log" : "none", "--port", String(port), "--inspector-port", String(inspector), "--persist-to", data, ...Object.entries(all).flatMap(([k, v]) => ["--var", `${k}:${v}`])],
      { env: { ...process.env, NO_PROXY: "127.0.0.1,localhost", CLOUDFLARE_CF_FETCH_ENABLED: "false", WRANGLER_SEND_METRICS: "false" }, cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: process.env.VERBOSE ? "inherit" : "ignore" });
    await until("the demo runs", () => fetch(base).then((r) => r.ok, () => false), 60_000);
  };
  const halt = async () => { if (server.exitCode !== null || server.signalCode) return; const ended = new Promise((r) => server.on("exit", r)); server.stdin.end(); await ended; };
  await start();
  const sockets = [];
  /** A page's connection. frames has all it heard, and state what it would show. */
  const connect = (path, { origin = base, pass } = {}) => new Promise((resolve, reject) => {
    const socket = new WebSocket(`${base.replace("http", "ws")}/chat/live${path}`, { headers: { origin }, ...(pass && { protocols: ["chat", `pass.${pass}`] }) });
    const page = { socket, frames: [], messages: [], chats: [], say: (m) => socket.send(JSON.stringify(m)),
      send: (text, more = {}) => { const id = crypto.randomUUID(); page.say({ t: "send", id, text, files: [], context: null, ...more }); page.sent = more.id ? page.sent : id; return id; },
      /** Sends a new version of a message. */
      edit: (message, text, more = {}) => page.send(text, { edits: message.id, ...more }),
      /** Shows another version, and waits for it. */
      turn: async (id) => { page.say({ t: "turn", id }); await until("the other version", () => page.messages.some((m) => m.id === id)); },
      /** What is on show: who, and the first words. */
      said: () => page.messages.map((m) => `${m.from.kind === "chat" ? m.from.name : m.from.kind}: ${page.text(m).split("\n")[0].slice(0, 30)}`),
      /** What was used today. */
      today: () => { const { answers, tokens, cost } = page.use.spans.find((s) => s.per === "day"); return { answers, tokens, cost }; },
      text: (m = page.messages.at(-1)) => m?.parts.filter((p) => p.type === "text").map((p) => p.text).join("") ?? "",
      /** The answer to what was sent last, when it's there. */
      done: (state = "done", ms) => until(`an answer that is ${state}`, () => { const m = page.messages.at(-1), at = page.messages.findIndex((x) => x.id === page.sent); return at >= 0 && page.messages.length - 1 > at && m.from.kind === "agent" && m.state === state && m; }, ms) };
    sockets.push(socket);
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      page.frames.push(m);
      if (m.t === "open") page.messages = m.messages;
      if (m.t === "turned") page.messages = m.messages;
      if (m.t === "message") { const at = page.messages.findIndex((x) => x.seq === m.message.seq); if (at < 0) page.messages.push(m.message); else page.messages[at] = m.message; }
      if (m.t === "add") { const part = page.messages.find((x) => x.id === m.id)?.parts[m.part]; if (part) part.text += m.text; }
      if (m.t === "open" || m.t === "acts") page.acts = m.acts;
      if (m.t === "gone") page.chats = page.chats.filter((c) => c.id !== m.id);
      if (m.t === "desk") page.chats = m.chats;
      if (m.t === "desk" || m.t === "use") page.use = m.use;
      if (m.t === "chat") { const at = page.chats.findIndex((c) => c.id === m.chat.id); if (at < 0) page.chats.push(m.chat); else page.chats[at] = m.chat; }
      if (page.frames.length === 1) resolve(page);
    };
    socket.onclose = () => { page.closed = true; };
    socket.onerror = () => reject(new Error("refused"));
  });
  /** Makes a chat and says something in it. */
  const chat = async (list, name, text) => {
    const id = crypto.randomUUID();
    list.say({ t: "new", id, name });
    await until(`${name} is in the list`, () => list.chats.some((c) => c.id === id));
    const page = Object.assign(await connect(`/${id}`), { id });
    if (text) { page.send(text); await page.done(); }
    return page;
  };
  /** What a search in the list finds. */
  const find = async (list, text) => { const id = crypto.randomUUID(); list.say({ t: "find", id, text }); return until(`an answer to ${text}`, () => list.frames.find((f) => f.t === "found" && f.id === id)); };
  return { base, data, helper, connect, chat, find, start, halt, async stop() { for (const s of sockets) s.close(); await halt(); await helper.stop(); rmSync(data, { recursive: true, force: true }); } };
}
