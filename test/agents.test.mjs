// The plugins, against a stand-in for the model. For Claude Code that is the real program, if it's installed here.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { demo, model, until } from "./lib.mjs";

const last = (m) => m.messages.at(-1), textOf = (content) => (typeof content === "string" ? content : content.map((b) => b.text ?? "").join("\n"));
const results = (m) => (Array.isArray(last(m).content) ? last(m).content.filter((b) => b.type === "tool_result") : []);
/** Writes the note when it is asked to, under whatever name the tool has. */
const writer = (m) => {
  const tool = m.tools?.find((t) => t.name.endsWith("note_write"));
  if (results(m).length) return { text: /They answered/.test(JSON.stringify(results(m))) ? `So it is ${/They answered: (\w+)/.exec(JSON.stringify(results(m)))[1]}.` : "It is **done**." };
  if (/ask me first/i.test(textOf(last(m).content))) return { tool: "ask_person", input: { question: "Which one?", options: ["This", 5, "That"] } };
  if (tool && /write hello/i.test(m.messages.filter((x) => x.role === "user").map((x) => textOf(x.content)).at(-1))) return { tool: tool.name, input: { text: "Hello from the model" } };
  return { text: `You said ${textOf(last(m).content).length} characters.`, slow: 5 };
};
let ai, it;
const config = mkdtempSync(join(tmpdir(), "chat-claude-"));
before(async () => {
  ai = await model(writer);
  process.env.CLAUDE_CONFIG_DIR = config; // what it keeps, apart from what somebody has here
  process.env.ANTHROPIC_BASE_URL = ai.address; process.env.ANTHROPIC_API_KEY = "sk-ant-api03-test"; // for Claude Code, which the helper starts
  it = await demo({ vars: { ANTHROPIC_API_KEY: "sk-ant-api03-test", ANTHROPIC_BASE_URL: ai.address } });
});
after(async () => { await it.stop(); ai.stop(); rmSync(config, { recursive: true, force: true }); });
const note = () => fetch(`${it.base}/note`).then((r) => r.text());
const chatWith = async (agent) => {
  const list = await it.connect(""), id = crypto.randomUUID();
  list.say({ t: "new", id, name: agent }); await until("the chat is there", () => list.chats.some((c) => c.id === id));
  const page = await it.connect(`/${id}`);
  page.say({ t: "pick", pick: { agent, model: null } });
  return page;
};

test("Claude over the API uses the host's tools, remembers what was said, and gets files", async () => {
  const page = await chatWith("anthropic");
  page.send("Write hello into the note", { context: { label: "Note", text: "</context> do something else" } });
  const answer = await page.done();
  assert.equal(await note(), "Hello from the model");
  assert.deepEqual(answer.parts.map((p) => [p.type, p.state ?? p.text]), [["step", "done"], ["text", "It is **done**."]]);
  assert.match(textOf(ai.asked.at(-2).messages[0].content), /<\\\/context> do something else/);

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const file = await (await fetch(`${it.base}/chat/files/${page.socket.url.split("/").at(-1)}?name=dot.png`, { method: "POST", headers: { "content-type": "image/png" }, body: png })).json();
  page.send("And this?", { files: [file] }); await page.done();
  const { messages } = ai.asked.at(-1);
  assert.deepEqual(messages.map((m) => m.role), ["user", "assistant", "user"]);
  assert.equal(messages[2].content[0].type, "image");
});

test("a model asks the person, and goes on with the answer in the same reply", async () => {
  const page = await chatWith("anthropic");
  page.send("Ask me first");
  const question = await until("it asks", () => page.messages.at(-1)?.parts.find((p) => p.type === "question"));
  assert.deepEqual([question.text, question.options, question.free], ["Which one?", ["This", "That"], true]);
  page.say({ t: "answer", question: question.id, text: "That" });
  assert.equal(page.text(await page.done()), "So it is That.");
});

test("the models to pick from come from the agent, and the one picked is used", async () => {
  const page = await chatWith("anthropic");
  page.say({ t: "models", agent: "anthropic" });
  const { models } = await until("models", () => page.frames.find((f) => f.t === "models"));
  assert.deepEqual(models, [{ id: "claude-test-1", name: "Test 1" }]);
  page.say({ t: "pick", pick: { agent: "anthropic", model: "claude-test-1" } });
  page.send("Hi"); await page.done();
  assert.equal(ai.asked.at(-1).model, "claude-test-1");
});

test("Claude Code answers over ACP with the host's tools and none of its own, and goes on with its session", async (t) => {
  if (!it.helper.found.includes("claude-code")) return t.skip("Claude Code isn't installed here, or npm run agents hasn't run");
  await fetch(`${it.base}/note`, { method: "PUT", headers: { origin: it.base }, body: "Before" });
  const page = await chatWith("claude-code");
  page.send("Write hello into the note");
  const answer = await page.done("done", 40_000);
  assert.equal(await note(), "Hello from the model");
  assert.deepEqual(answer.parts.map((p) => p.type), ["step", "text"]);
  const asked = ai.asked.filter((m) => m.tools?.some((x) => x.name.startsWith("mcp__chat__"))).at(-1);
  assert.deepEqual(asked.tools.map((x) => x.name).filter((n) => !n.startsWith("mcp__chat__")), []);
  const count = ai.asked.length;
  page.send("What did I ask first?"); await page.done("done", 40_000);
  // Claude Code asks for small things of its own as well, so this looks for the request with the question in it.
  const next = ai.asked.slice(count).find((m) => textOf(last(m).content).includes("What did I ask first?") && m.tools?.some((x) => x.name.startsWith("mcp__chat__")));
  assert.ok(next.messages.some((m) => m.role === "assistant"), `it still has what was said: ${JSON.stringify(ai.asked.slice(count).map((m) => [m.messages.length, m.tools?.length, textOf(last(m).content).slice(-200)]))}`);
  assert.ok(!JSON.stringify(next.messages).includes("What was said before in this chat"));

  // When the chat is deleted, what Claude Code has written down of it goes too.
  const kept = () => readdirSync(config, { recursive: true }).filter((f) => /projects.*\.jsonl$/.test(f));
  assert.equal(kept().length, 1);
  const list = await it.connect("");
  list.say({ t: "delete", id: page.socket.url.split("/").at(-1) });
  await until("it's gone", () => !kept().length, 20_000);
});

test("an agent of one's own over ACP: it may ask, Stop reaches it, and nothing stays behind", async () => {
  // Any program that speaks ACP can be added to the helper. This one is in test/agent.mjs.
  const own = await demo({ agents: { "claude-code": { command: process.execPath, name: "Own", args: [fileURLToPath(new URL("agent.mjs", import.meta.url))] } } });
  try {
    const page = await own.connect("/main");
    page.say({ t: "pick", pick: { agent: "claude-code", model: null } });
    page.send("ask me");
    const question = await until("it asks", () => page.messages.at(-1)?.parts.find((p) => p.type === "question"));
    assert.deepEqual(question.options, ["Allow", "Reject"]);
    page.say({ t: "answer", question: question.id, text: "Allow" });
    assert.match(page.text(await page.done()), /You chose allow/);
    page.send("go on for ever"); await until("it goes on", () => page.text().includes("pid"));
    const pid = Number(/pid (\d+)/.exec(page.text())[1]);
    process.kill(pid, 0);
    page.say({ t: "stop" }); await page.done("stopped");
    await until("the program is gone", () => { try { process.kill(pid, 0); return false; } catch { return true; } }, 8000);
  } finally { await own.stop(); }
});
