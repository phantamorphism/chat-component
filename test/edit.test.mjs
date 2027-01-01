// Editing a message that was sent, on a real workerd.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { textOf } from "./acting.mjs";
import { demo, model, sleep, until } from "./lib.mjs";

let it, list, ai, answers;
/** Says what it was asked, unless a test wants something else. */
const echo = (m) => ({ text: `You said: ${textOf(m.messages.at(-1).content).split("\n").at(-1)}` });
before(async () => {
  ai = await model((m) => answers(m));
  it = await demo({ vars: { CHAT_AGENT: "anthropic", ANTHROPIC_API_KEY: "sk-ant-api03-test", ANTHROPIC_BASE_URL: ai.address } });
  list = await it.connect("");
});
after(async () => { await it.stop(); ai.stop(); });
const fresh = (name) => { answers = echo; return it.chat(list, name); };
const say = async (page, text, more) => { page.send(text, more); return page.done(); };
const change = async (page, message, text, more) => { page.edit(message, text, more); return page.done(); };
/** What the model was told last, as roles and texts. */
const asked = () => ai.asked.at(-1).messages.map((m) => `${m.role}: ${textOf(m.content)}`);

test("the edited message is answered anew, and the model hears nothing of the old one", async () => {
  const page = await fresh("Plain");
  await say(page, "one"); await say(page, "two"); await say(page, "three");
  const [, , two] = page.messages;
  await change(page, two, "two, but better");
  assert.deepEqual(page.said(), ["person: one", "agent: You said: one", "person: two, but better", "agent: You said: two, but better"]);
  assert.deepEqual(asked(), ["user: one", "assistant: You said: one", "user: two, but better"]);
  assert.deepEqual(page.messages[2].versions, [two.id, page.messages[2].id]);
  assert.deepEqual((await it.connect(`/${page.id}`)).messages, page.messages);
});

test("the version before is a press away with everything after it, in every window, and goes on from there", async () => {
  const page = await fresh("Back"), other = await it.connect(`/${page.id}`);
  await say(page, "one"); await say(page, "two");
  const [one] = page.messages;
  await change(page, one, "uno");
  const [uno] = page.messages;
  await page.turn(one.id);
  await until("the other window follows", () => other.messages[0].id === one.id);
  assert.deepEqual(page.said(), ["person: one", "agent: You said: one", "person: two", "agent: You said: two"]);
  assert.deepEqual(other.messages, page.messages);
  await say(page, "three");
  assert.deepEqual(asked(), ["user: one", "assistant: You said: one", "user: two", "assistant: You said: two", "user: three"]);
  await page.turn(uno.id);
  assert.deepEqual(page.said(), ["person: uno", "agent: You said: uno"]);
  await page.turn(one.id);
  assert.equal(page.messages.length, 6);
  // A third one, and one inside a version.
  await change(page, page.messages[2], "zwei"); await change(page, page.messages[0], "eins");
  assert.equal(page.messages[0].versions.length, 3);
  await page.turn(one.id);
  assert.deepEqual(page.said(), ["person: one", "agent: You said: one", "person: zwei", "agent: You said: zwei"]);
});

test("everything is there after a restart, and an old page's messages can be loaded from the version on show", async () => {
  const page = await fresh("Long");
  for (let i = 0; i < 35; i++) await say(page, `n${i}`);
  const first = page.messages[0], n10 = page.messages[20];
  await change(page, page.messages[60], "other end");
  await it.halt(); await it.start();
  list = await it.connect("");
  const again = await it.connect(`/${page.id}`);
  assert.equal(again.messages.length, 60);
  assert.equal(again.frames[0].more, true);
  assert.equal(again.text(again.messages.at(-2)), "other end");
  again.say({ t: "older", before: again.messages[0].seq });
  const older = await until("older ones", () => again.frames.find((f) => f.t === "older"));
  assert.deepEqual([older.messages[0].id, older.messages.length, older.more], [first.id, 2, false]);
  await again.turn(again.messages.at(-2).versions[0]);
  assert.equal(again.text(), "You said: n34");
  // All of a version comes at once, with some of what is before it, so that a page can leave the message where it is.
  await change(again, again.messages.find((m) => m.id === n10.id) ?? n10, "n10 again");
  await again.turn(n10.id);
  assert.equal(again.text(), "You said: n34");
  assert.equal(again.messages.findIndex((m) => m.id === n10.id), 20);
});

test("while an answer is going on: it ends, and what still waits goes along with the new one", async () => {
  const page = await fresh("Busy");
  await say(page, "one");
  answers = () => ({ text: "word ".repeat(400), slow: 20 });
  page.send("two"); await until("it writes", () => page.text().length > 20 && page.messages.at(-1).state === "working");
  const waits = page.send("and this"); await until("it waits", () => page.messages.at(-1).id === waits);
  const two = page.messages[2];
  answers = echo;
  page.edit(two, "two again"); await page.done();
  assert.deepEqual(page.said().slice(2), ["person: two again", "person: and this", "agent: You said: and this"]);
  assert.match(asked().at(-1), /^user: two again\n\nand this$/);
  assert.equal(page.messages[3].id, waits);
  await sleep(700);
  assert.ok(page.messages.every((m) => m.state === "done"));
  await page.turn(two.id);
  assert.deepEqual(page.messages.map((m) => m.state), ["done", "done", "done", "stopped"]);
  assert.match(page.text(), /^word word/);
});

test("a message that still waits is only changed, in its place, and has no versions", async () => {
  const page = await fresh("Waiting");
  answers = () => ({ text: "word ".repeat(60), slow: 20 });
  page.send("one"); await until("it writes", () => page.text().length > 20);
  page.send("first"); page.send("second"); await until("they wait", () => page.messages.length === 4);
  const waits = page.messages[2], working = page.messages[1].id;
  const now = page.edit(waits, "first, changed");
  await until("it's changed", () => page.messages[2].id === now);
  // Another window hasn't heard of that yet and edits what was there.
  const last = page.edit(waits, "first, changed twice");
  await until("it's changed again", () => page.messages[2].id === last);
  answers = echo;
  page.send("third"); await page.done();
  assert.equal(page.messages[1].id, working);
  assert.equal(page.messages[1].state, "done");
  assert.match(asked().at(-1), /^user: first, changed twice\n\nsecond\n\nthird$/);
  assert.ok(page.messages.every((m) => !m.versions));
  // Its old id is still known, so a page that sends it again doesn't bring it back.
  page.send("first", { id: waits.id }); await until("it's told", () => page.frames.some((f) => f.t === "taken" && f.id === waits.id));
  assert.equal(page.messages.length, 6);
});

test("what was written after it and answered together with it comes along", async () => {
  const page = await fresh("Together");
  answers = () => ({ text: "word ".repeat(40), slow: 20 });
  page.send("start"); await until("it writes", () => page.text().length > 20);
  page.send("a table"); page.send("for Friday"); answers = echo; await page.done();
  const table = page.messages[2];
  await change(page, table, "a table for four");
  assert.deepEqual(page.said().slice(2), ["person: a table for four", "person: for Friday", "agent: You said: for Friday"]);
  await page.turn(table.id);
  assert.deepEqual(page.said().slice(2), ["person: a table", "person: for Friday", "agent: You said: for Friday"]);
  assert.equal((await it.find(list, "for Friday")).hits.filter((h) => h.from.kind === "person").length, 1);
});

test("sending an edit twice is sending it once, and two windows that edit the same message make two versions", async () => {
  const page = await fresh("Twice"), other = await it.connect(`/${page.id}`);
  await say(page, "one");
  const [one] = page.messages, id = page.edit(one, "two");
  page.edit(one, "two", { id }); await page.done(); page.edit(one, "two", { id }); await sleep(300);
  assert.deepEqual(page.messages[0].versions.length, 2);
  assert.equal(page.messages.length, 2);
  await change(other, one, "three");
  assert.deepEqual(other.said(), ["person: three", "agent: You said: three"]);
  assert.equal(other.messages[0].versions.length, 3);
  // One that arrived before the edit, sent again by a page that didn't hear of it.
  page.send("one", { id: one.id });
  await until("it's told that it's there", () => page.frames.some((f) => f.t === "taken" && f.id === one.id));
  assert.equal(page.messages.length, 2);
});

test("files and context: what is sent with the new version counts", async () => {
  const page = await fresh("Files");
  const up = async (name, text) => (await fetch(`${it.base}/chat/files/${page.id}?name=${name}`, { method: "POST", headers: { "content-type": "text/plain" }, body: text })).json();
  const a = await up("a.txt", "alpha"), b = await up("b.txt", "beta");
  await say(page, "read", { files: [a, b], context: { label: "Note", text: "old note" } });
  const old = page.messages[0];
  await change(page, old, "read again", { files: [b], context: { label: "Note", text: "new note" } });
  const told = asked().join("\n");
  assert.match(told, /beta/); assert.match(told, /new note/);
  assert.doesNotMatch(told, /alpha|old note/);
  await page.turn(old.id);
  assert.deepEqual(page.messages[0].parts.filter((p) => p.type === "file").map((p) => p.name), ["a.txt", "b.txt"]);
  assert.equal((await fetch(`${it.base}/chat/files/${page.id}/${a.id}`)).status, 200);
});

test("what an agent did stays: the message says so, the model hears it once, and a look isn't worth a word", async () => {
  const page = await fresh("Done");
  let next = ["note_read", "note_write"];
  answers = (m) => { const tool = next.shift(); return tool ? { tool, input: tool === "note_write" ? { text: "Changed by the first version" } : {} } : echo(m); };
  await say(page, "change the note");
  await change(page, page.messages[0], "never mind");
  assert.equal(await (await fetch(`${it.base}/note`)).text(), "Changed by the first version");
  assert.deepEqual(page.messages[0].parts[0], { type: "stands", done: ["Writing the note"], chats: [] });
  assert.match(asked()[0], /this was already done, and nobody has undone it: "Writing the note"\./);
  // The next version still knows it. What is said after that doesn't say it again.
  await change(page, page.messages[0], "really, never mind");
  assert.deepEqual(page.messages[0].parts[0].done, ["Writing the note"]);
  await say(page, "fine");
  assert.deepEqual(page.messages[2].parts.map((p) => p.type), ["text"]);
  // Back in the first one, something done in another is news.
  next = ["note_write"];
  await change(page, page.messages[2], "write it");
  await page.turn(page.messages[0].versions[0]);
  await say(page, "and now?");
  assert.deepEqual(page.messages.at(-2).parts[0], { type: "stands", done: ["Writing the note"], chats: [] });
});

test("something that was stopped in the middle may have been done, and that is said too", async () => {
  const { standsOf } = await versions();
  const answer = (...parts) => ({ from: { kind: "agent" }, parts });
  assert.deepEqual(standsOf([answer({ type: "step", title: "Writing", state: "failed", cut: true }, { type: "step", title: "Asking", state: "failed" }), answer({ type: "chat", chat: "1", name: "Venue" }, { type: "chat", chat: "1", name: "Venue" })]),
    { type: "stands", done: ["Writing (stopped in the middle)"], chats: [{ id: "1", name: "Venue" }] });
  assert.equal(standsOf([answer({ type: "text", text: "hi" })]), null);
});

test("nobody edits what somebody else or an agent has said, and nothing that was written gets lost", async () => {
  const page = await fresh("Theirs");
  await say(page, "one");
  await change(page, page.messages[1], "I said this");
  page.edit({ id: "no-such-message" }, "and this"); await page.done();
  assert.deepEqual(page.said(), ["person: one", "agent: You said: one", "person: I said this", "agent: You said: I said this", "person: and this", "agent: You said: and this"]);
  page.say({ t: "turn", id: "no-such-message" }); page.say({ t: "turn", id: 5 }); await sleep(100);
  assert.equal(page.messages.length, 6);
});

test("nothing turns while somebody answers", async () => {
  const page = await fresh("Steady");
  await say(page, "one"); const [one] = page.messages;
  await change(page, one, "two");
  answers = () => ({ text: "word ".repeat(40), slow: 20 });
  page.send("three"); await until("it writes", () => page.text().length > 20);
  page.say({ t: "turn", id: one.id });
  await page.done();
  assert.equal(page.text(page.messages[0]), "two");
});

test("a search finds other versions too, and says so", async () => {
  const page = await fresh("Search");
  await say(page, "a zebra"); await change(page, page.messages[0], "a giraffe");
  const { hits } = await it.find(list, "zebra");
  assert.deepEqual(hits.map((h) => [h.from.kind, h.aside]), [["agent", true], ["person", true]]);
  assert.deepEqual((await it.find(list, "giraffe")).hits.map((h) => h.aside), [undefined, undefined]);
  await page.turn(hits[0].message);
  assert.equal(page.text(page.messages[0]), "a zebra");
});

test("after a restart in the middle: what waited is still there, in its version, and an edit of it has it answered", async () => {
  const page = await fresh("Restart");
  await say(page, "one"); await change(page, page.messages[0], "two");
  answers = () => ({ text: "word ".repeat(400), slow: 20 });
  page.send("three"); await until("it writes", () => page.text().length > 20);
  page.send("waits"); await until("it waits", () => page.messages.at(-1).state === "queued"); await sleep(800);
  await it.halt(); await it.start(); list = await it.connect("");
  const again = await it.connect(`/${page.id}`);
  assert.deepEqual(again.messages.map((m) => m.state), ["done", "done", "done", "cut", "queued"]);
  const waits = again.messages.at(-1);
  answers = echo;
  await again.turn(again.messages[0].versions[0]);
  await say(again, "here");
  assert.deepEqual(again.said(), ["person: one", "agent: You said: one", "person: here", "agent: You said: here"]);
  await again.turn(waits.id);
  assert.equal(again.messages.at(-1).state, "queued");
  await change(again, waits, "waits no more");
  assert.deepEqual(again.said().slice(-2), ["person: waits no more", "agent: You said: waits no more"]);
});

test("an answer that failed can be tried again after an edit, and the list shows how the chat stands", async () => {
  const page = await fresh("Failing");
  await say(page, "one");
  answers = (m) => ({ text: "x", stop: "max_tokens" });
  page.edit(page.messages[0], "two"); await page.done("failed");
  await until("the list says so", () => list.chats.find((c) => c.id === page.id).state === "failed");
  answers = echo;
  const failed = page.messages[1].id;
  page.say({ t: "retry" }); await until("another answer", () => page.messages.at(-1).id !== failed && page.messages.at(-1).state === "done");
  const again = await it.connect(`/${page.id}`);
  assert.deepEqual(again.said(), ["person: two", "agent: You said: two"]);
  await until("the list shows it", () => list.chats.find((c) => c.id === page.id).last === "You said: two");
});

/** The files of all chats on disk, of a server that is stopped. */
const databases = () => { const all = []; (function walk(folder) { for (const e of readdirSync(folder, { withFileTypes: true })) if (e.isDirectory()) walk(join(folder, e.name)); else if (folder.endsWith("-Chat") && e.name.endsWith(".sqlite")) all.push(join(folder, e.name)); })(it.data); return all; };
test("a chat from before this opens as it was, and its messages can be edited", async () => {
  const page = await fresh("Old");
  for (const text of ["one", "two", "three"]) await say(page, text);
  const had = page.messages;
  await it.halt();
  let taken = 0;
  for (const file of databases()) {
    const db = new DatabaseSync(file);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'messages'").get() && db.prepare("SELECT 1 FROM messages WHERE id = ?").get(had[0].id)) { for (const c of ["parent", "off", "first"]) db.exec(`ALTER TABLE messages DROP COLUMN ${c}`); taken++; }
    db.close();
  }
  assert.equal(taken, 1);
  await it.start(); list = await it.connect("");
  const again = Object.assign(await it.connect(`/${page.id}`), { id: page.id });
  assert.deepEqual(again.messages, had);
  await change(again, again.messages[2], "zwei");
  assert.deepEqual(again.said(), ["person: one", "agent: You said: one", "person: zwei", "agent: You said: zwei"]);
  await again.turn(had[2].id);
  assert.deepEqual(again.messages.map((m) => m.id), had.map((m) => m.id));
  await change(again, again.messages[0], "eins"); await again.turn(had[0].id);
  assert.deepEqual(again.messages.map((m) => m.id), had.map((m) => m.id));
});

/** versions.ts as it is, for what can't be made to happen from outside. */
async function versions() {
  const { build } = await import("esbuild");
  const { outputFiles: [{ text }] } = await build({ entryPoints: [fileURLToPath(new URL("../src/versions.ts", import.meta.url))], bundle: true, format: "esm", write: false });
  return import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`);
}
