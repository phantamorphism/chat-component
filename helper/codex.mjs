// Codex as an agent that speaks ACP, so that the chat can use it like any other. It starts `codex app-server`, which is
// what Codex's own apps talk to, and passes on what the chat needs of it and nothing else. So nobody who reaches this can
// get at the rest of that server, which could run commands and read files.
//
// Codex gets the host's tools and none of its own. It has a way to start for that, `isolatedDynamicTools`: no shell, no
// patches, no files, no web, no other agents, and none of the servers, hooks, skills and AGENTS.md of whoever uses this
// machine. It says in its answer that it did that. One that doesn't say so gets no message at all.
//
// Codex only does this for a thread that it doesn't write down. So every answer is a thread of its own that hears what was
// said before, and when it's over, Codex has kept nothing of the chat.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const TOO_OLD = "This version of Codex can't leave its own tools out, so it can't answer here. Update it to 0.179 or later and try again.";
const ABOUT = "You are Codex, and you answer in a chat that is part of an app. You have the tools that are given to you here and no others: you can't run commands, open files on this machine or look things up on the web. If something would need that, say so. Write in Markdown, and keep it as short as the question allows.";
/** What may happen in a thread. Anything else would be a tool of its own, and ends it. */
const EXPECTED = new Set(["userMessage", "agentMessage", "reasoning", "dynamicToolCall", "contextCompaction"]);

/** One side of a connection: a line of JSON each way for every message. */
function side(input, output, handle, extra = {}) {
  const waiting = new Map();
  let next = 0;
  const say = (message) => { output.write(`${JSON.stringify({ ...extra, ...message })}\n`); };
  createInterface({ input }).on("line", async (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m?.method === undefined) {
      const { resolve, reject } = waiting.get(m?.id) ?? {};
      waiting.delete(m?.id);
      if (m?.error) reject?.(new Error(String(m.error.message ?? "Something went wrong."))); else resolve?.(m?.result ?? {});
    } else if (m.id === undefined) handle(m.method, m.params ?? {}, false);
    else try { say({ id: m.id, result: await handle(m.method, m.params ?? {}, true) ?? {} }); } catch (e) { say({ id: m.id, error: { code: -32603, message: e.message } }); }
  });
  return {
    ask: (method, params) => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); say({ id, method, params }); }),
    tell: (method, params) => say({ method, params }),
    lost(e) { for (const { reject } of waiting.values()) reject(e); waiting.clear(); },
  };
}

// Plugins and connected apps aren't used here anyway. Without these it would fetch a list of them each time it starts.
const program = spawn(process.env.CODEX_PATH ?? "codex", ["app-server", "-c", "features.plugins=false", "-c", "features.apps=false"], { stdio: ["pipe", "pipe", "inherit"] });
const gone = (e) => { codex.lost(e); console.error(e.message); process.exit(1); };
program.on("error", gone).on("exit", () => gone(new Error("Codex ended.")));
program.stdin.on("error", () => {});
process.stdin.on("end", () => { program.kill(); process.exit(); });

const codex = side(program.stdout, program.stdin, fromCodex), chat = side(process.stdin, process.stdout, fromChat, { jsonrpc: "2.0" });

/** The one thread there is, and the answer that is being written in it. */
let thread = null, server = null, model = null, turn = null;
/** What Codex has said it has used until now. */
let told = {};

async function fromChat(method, params, asked) {
  if (method === "session/cancel") { if (turn) { turn.stopped = true; halt(); } return; }
  if (!asked) return;
  if (method === "initialize") {
    await codex.ask("initialize", { clientInfo: { name: "chat-component", title: "Chat", version: "0.1.0" }, capabilities: { experimentalApi: true } });
    codex.tell("initialized", {});
    return { protocolVersion: 1, agentInfo: { name: "codex", version: "0.1.0" }, agentCapabilities: { promptCapabilities: { image: true, _meta: { earlier: true } }, mcpCapabilities: { acp: true }, sessionCapabilities: { systemPrompt: {} } } };
  }
  if (method === "session/new") return start(params);
  if (params.sessionId !== thread || !thread) throw new Error("There is no such session.");
  if (method === "session/set_config_option" && params.configId === "model") { model = String(params.value); return {}; }
  if (method === "session/prompt" && !turn) return answer(params);
  throw new Error(`There is no ${method} here.`);
}

async function start({ cwd, mcpServers = [], systemPrompt }) {
  if (thread) throw new Error("There is a session already.");
  // If it can't tell, the answer itself will say what is wrong.
  const { account, requiresOpenaiAuth } = await codex.ask("account/read", {}).catch(() => ({}));
  if (!account && requiresOpenaiAuth) throw new Error("Authentication required");
  server = mcpServers.find((s) => s.type === "acp")?.serverId ?? null;
  const tools = server === null ? [] : (await mcp("tools/list")).tools;
  const made = await codex.ask("thread/start", {
    cwd, ephemeral: true, isolatedDynamicTools: true, environments: [], approvalPolicy: "never", sandbox: "read-only",
    dynamicTools: tools.map(({ name, description, inputSchema }) => ({ type: "function", name, description: description ?? "", inputSchema })),
    baseInstructions: ABOUT, developerInstructions: (systemPrompt?.content ?? []).map((c) => c.text ?? "").join("\n\n"),
  });
  if (made.isolatedDynamicTools !== true) throw new Error(TOO_OLD);
  thread = made.thread.id; model = made.model;
  const { data } = await codex.ask("model/list", {});
  return { sessionId: thread, configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: model, options: data.map((m) => ({ value: m.model, name: m.displayName, description: m.description })) }] };
}

async function answer({ prompt = [], _meta }) {
  const mine = turn = { id: null, stopped: false };
  const over = new Promise((resolve, reject) => { mine.end = resolve; mine.fail = reject; });
  over.catch(() => {});
  try {
    const earlier = Array.isArray(_meta?.earlier) ? _meta.earlier : [];
    if (earlier.length) await codex.ask("thread/inject_items", { threadId: thread, items: earlier.map(({ role, content }) => (role === "assistant" ? { type: "message", role, content: [{ type: "output_text", text: content }] } : { type: "message", role: "user", content: [{ type: "input_text", text: content }] })) });
    const input = prompt.flatMap((c) => (c.type === "text" ? [{ type: "text", text: c.text, text_elements: [] }] : c.type === "image" ? [{ type: "image", url: `data:${c.mimeType};base64,${c.data}` }] : []));
    mine.id = (await codex.ask("turn/start", { threadId: thread, input, model })).turn.id;
    if (mine.stopped) halt();
    return await over;
  } finally { turn = null; }
}
const halt = () => { if (turn?.id) codex.ask("turn/interrupt", { threadId: thread, turnId: turn.id }).catch(() => {}); };

async function fromCodex(method, params, asked) {
  if (asked) {
    // The only thing it can want is one of the host's tools. Whatever else it asks for, such as to run something, is refused.
    if (method !== "item/tool/call" || params.threadId !== thread || server === null) throw new Error("This isn't available here.");
    try {
      const { content = [], isError } = await mcp("tools/call", { name: params.tool, arguments: params.arguments ?? {} });
      return { success: !isError, contentItems: content.filter((c) => c.type === "text").map((c) => ({ type: "inputText", text: c.text })) };
    } catch (e) { return { success: false, contentItems: [{ type: "inputText", text: e.message }] }; }
  }
  if (!turn || params.threadId !== thread) return;
  const { item } = params;
  if (/^item\/(started|completed)$/.test(method) && !EXPECTED.has(item?.type)) { turn.fail(new Error("Codex used a tool that it shouldn't have here, so it was stopped.")); halt(); return; }
  if (method === "item/agentMessage/delta") chat.tell("session/update", { sessionId: thread, update: { sessionUpdate: "agent_message_chunk", messageId: params.itemId, content: { type: "text", text: params.delta } } });
  if (method === "thread/tokenUsage/updated") {
    // The total goes up with each request. What came since the last time is what is passed on.
    const { total } = params.tokenUsage, since = (name) => (total[name] ?? 0) - (told[name] ?? 0);
    const usage = { totalTokens: since("totalTokens"), inputTokens: since("inputTokens"), outputTokens: since("outputTokens"), cachedReadTokens: since("cachedInputTokens"), cachedWriteTokens: since("cacheWriteInputTokens") };
    told = total;
    if (usage.totalTokens > 0) chat.tell("session/update", { sessionId: thread, update: { sessionUpdate: "token_usage", model, usage } });
  }
  if (method === "turn/completed") {
    const { status, error } = params.turn;
    if (status === "failed") turn.fail(new Error(error?.codexErrorInfo === "unauthorized" ? "Authentication required" : plain(error?.message)));
    else turn.end({ stopReason: status === "interrupted" ? "cancelled" : "end_turn" });
  }
}
/** What it says went wrong, which can be the whole answer of an API. */
function plain(text = "It ended without an answer.") {
  try { text = JSON.parse(text).error?.message ?? text; } catch { /* words already */ }
  return `Codex: ${String(text).trim().slice(0, 300)}`;
}

/** Asks the host's tools, over the connection to the chat. */
async function mcp(method, params = {}) {
  const { result, error } = await chat.ask("mcp/message", { serverId: server, method, params });
  if (error) throw new Error(error.message);
  return result;
}
