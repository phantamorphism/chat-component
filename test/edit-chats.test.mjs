// Editing where the main chat and others work together, on a real workerd.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { acting, results, said, starts, textOf } from "./acting.mjs";
import { sleep, until } from "./lib.mjs";

let a;
before(async () => { a = await acting(); });
after(() => a.stop());
const from = (name) => a.page.messages.filter((m) => m.from.name === name);
const named = (name) => until(`${name} is there`, () => a.list.chats.find((c) => c.name === name));
/** Main starts a chat, hears from it, and is done with that. */
const ran = async (name) => {
  a.main = starts([name]); await a.go();
  await until("main is told and has said so", () => { const at = a.page.messages.findIndex((m) => m.from.name === name); return at >= 0 && a.page.messages.slice(at).some((m) => m.alone && m.state === "done"); });
  const page = await a.it.connect(`/${(await named(name)).id}`);
  return page;
};
const change = async (page, message, text) => { page.edit(message, text); return page.done(); };
const asked = () => a.asked().messages.map((m) => textOf(m.content)).join("\n");

test("main edits what started a chat: the chat is still there, both are told, and its result stays with the old version", async () => {
  await ran("Venue");
  const go = a.page.messages.find((m) => a.page.text(m) === "go"), { id } = await named("Venue");
  a.main = () => ({ text: "All right." });
  await change(a.page, go, "don't start anything");
  assert.deepEqual(a.page.messages[0].parts[0], { type: "stands", done: [], chats: [{ id, name: "Venue" }] });
  assert.match(asked(), new RegExp(`gave the chat "Venue", id ${id}, something to do`));
  assert.deepEqual(from("Venue"), []);
  assert.ok(a.list.chats.some((c) => c.id === id));
  await a.page.turn(go.id);
  assert.equal(from("Venue").length, 1);
  assert.ok(!from("Venue")[0].gone);
});

test("a result that has nothing to do with the edited message comes along, and there is one of it in each version", async () => {
  await ran("Printing");
  a.main = () => ({ text: "Hm." });
  a.page.send("how are you"); await a.page.done();
  const how = a.page.messages.at(-2), { id } = await named("Printing");
  // It's told something else from outside main, as an answer that comes in late would be.
  const other = await a.it.connect(`/${id}`);
  a.main = (m) => (results(m).length ? { text: "Told." } : /tell/.test(said(m)) ? { tool: "chat_tell", input: { chat: id, text: "and in color?" } } : { text: "Hm." });
  a.other = () => ({ text: "word ".repeat(60), slow: 20 });
  const before = from("Printing").length;
  a.page.send("tell it"); await a.page.done();
  a.page.send("meanwhile"); await a.page.done();
  const meanwhile = a.page.messages.find((m) => a.page.text(m) === "meanwhile");
  await until("the result is in", () => from("Printing").length === before + 1, 20_000);
  await until("main is done with it", () => a.page.messages.at(-1).alone && a.page.messages.at(-1).state === "done", 20_000);
  const result = from("Printing").at(-1);
  await change(a.page, meanwhile, "meanwhile, something else");
  assert.equal(from("Printing").length, before + 1);
  const at = a.page.messages.findIndex((m) => a.page.text(m) === "meanwhile, something else");
  assert.equal(a.page.messages[at - 1].from.name, "Printing"); // it was there before this was written
  assert.match(said(a.asked()), /<result chat="Printing"[\s\S]*meanwhile, something else$/);
  await a.page.turn(meanwhile.id);
  assert.deepEqual(from("Printing").slice(-1).map((m) => m.id), [result.id]);
  // The one that asked for it takes it along when it goes.
  await change(a.page, how, "how is it going");
  assert.equal(from("Printing").length, before);
  other.socket.close(); a.other = () => ({ text: "It is done." });
});

test("an edit in a chat: main shows that what it was told is no longer there, and that it is when one goes back", async () => {
  const hall = await ran("Hall");
  a.main = () => ({ text: "Hm." });
  const count = from("Hall").length;
  hall.send("what about Sunday"); await hall.done();
  const sunday = hall.messages.at(-2);
  // This one came after the answer that main has.
  await change(hall, sunday, "what about Monday"); await sleep(200);
  assert.deepEqual(from("Hall").map((m) => !!m.gone), [false]);
  // Main tells it something, and is told what came of it.
  const { id } = await named("Hall");
  a.main = (m) => (results(m).length ? { text: "Told." } : /tell/.test(said(m)) ? { tool: "chat_tell", input: { chat: id, text: "is it free?" } } : { text: "Hm." });
  a.page.send("tell it"); await a.page.done();
  await until("main hears, and is done with it", () => from("Hall").length === count + 1 && a.page.messages.at(-1).alone && a.page.messages.at(-1).state === "done");
  const monday = hall.messages.find((m) => hall.text(m) === "what about Monday");
  await change(hall, monday, "what about Tuesday");
  await until("main shows that", () => from("Hall").at(-1).gone);
  assert.deepEqual(from("Hall").map((m) => !!m.gone), [false, true]);
  assert.ok(await a.quiet());
  a.page.send("so?"); await a.page.done();
  assert.match(asked(), /Something was edited in that chat since, so this is no longer what it says\.\]\n<result chat="Hall"/);
  const again = await a.it.connect("/main");
  assert.ok(again.messages.filter((m) => m.from.name === "Hall").at(-1).gone);
  await hall.turn(monday.id);
  await until("it's there again", () => !from("Hall").at(-1).gone);
});

test("when what main has asked for is answered anew, main hears the new answer, and when it's gone main hears that", async () => {
  const room = await ran("Room"), { id } = await named("Room");
  const tell = (m) => (results(m).length ? { text: "Told." } : /tell/.test(said(m)) ? { tool: "chat_tell", input: { chat: id, text: "is it free?" } } : { text: "Hm." });
  // Somebody writes in it while it's busy, and main too. One answer is for both.
  a.main = tell; a.other = () => ({ text: "word ".repeat(150), slow: 20 });
  room.send("look"); await until("it writes", () => room.text().length > 20);
  room.send("a big one"); await until("it waits", () => room.messages.at(-1).state === "queued");
  a.page.send("tell it"); await a.page.done();
  a.other = () => ({ text: "Yes, for 20." }); await room.done("done", 20_000);
  await until("main hears", () => a.page.text(from("Room").at(-1)) === "Yes, for 20.");
  const big = room.messages.find((m) => room.text(m) === "a big one");
  a.other = () => ({ text: "Yes, for 80." });
  await change(room, big, "a very big one");
  assert.deepEqual(room.said().slice(-3), ["person: a very big one", "Main: is it free?", "agent: Yes, for 80."]);
  await until("main hears the new one", () => a.page.text(from("Room").at(-1)) === "Yes, for 80.");
  assert.deepEqual(from("Room").slice(-2).map((m) => !!m.gone), [true, false]);

  // It works on something for main, and somebody edits what was before that.
  a.other = () => ({ text: "word ".repeat(300), slow: 20 });
  await until("main is done", () => a.page.messages.at(-1).state === "done");
  a.page.send("tell it again"); await a.page.done();
  await until("it works on that", () => room.messages.at(-1).state === "working" && room.text().length > 20);
  a.other = () => ({ text: "Small is fine." });
  await change(room, room.messages.find((m) => room.text(m) === "look"), "look again");
  const last = await until("main hears that", () => /edited an earlier message in this chat/.test(a.page.text(from("Room").at(-1))) && from("Room").at(-1));
  assert.equal(last.state, "failed");
});
