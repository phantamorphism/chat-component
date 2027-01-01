// The server goes away while other chats are answering, and comes back. On a real workerd, which is really stopped.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { acting, isMain, said, starts } from "./acting.mjs";
import { sleep, until } from "./lib.mjs";

let a;
const LONG = () => ({ text: "word ".repeat(2000), slow: 50 }), NOTED = () => ({ text: "Noted." });
/** Longer than it takes until every chat that was answering is awake again. */
const AWAKE = 27_000;
before(async () => { a = await acting(); });
after(() => a.stop());
const restart = async () => { await a.it.halt(); await a.it.start(); };
const from = (name) => a.page.messages.filter((m) => m.from.kind === "chat" && m.from.name === name);
const named = (name) => a.list.chats.find((c) => c.name === name);
/** Has the main chat start these, and waits until they all write. Looks at that from outside, so nothing else keeps them awake. */
async function busy(...names) {
  a.main = starts(names, a.main); a.other = LONG;
  const before = a.ai.asked.filter((m) => !isMain(m)).length;
  await a.go();
  await until("they are at it", () => a.ai.asked.filter((m) => !isMain(m)).length === before + names.length && names.every((n) => named(n)?.state === "working"));
  await sleep(900); // what they write is kept about once a second
}

test("the main chat hears once that they were cut off, and goes on by itself", { timeout: 150_000 }, async () => {
  a.main = NOTED;
  await busy("Venue", "Printing");
  const mine = await a.it.chat(a.list, "Mine"); mine.send("Tell me"); await until("it writes", () => mine.text().length > 20);
  await restart(); await restart(); // the second time before anybody had to hear of the first
  await a.open();
  await until("it goes on", () => a.alone().at(-1)?.state === "done", 40_000);
  for (const name of ["Venue", "Printing"]) {
    assert.equal(from(name).length, 1);
    assert.equal(from(name)[0].state, "failed");
    assert.match(a.page.text(from(name)[0]), /server went away/);
    assert.equal(named(name).state, "failed", "the list doesn't say that it's still at it");
  }
  assert.match(said(a.asked()), /<result chat="Venue"[^]*server went away[^]*<\/result>/);
  assert.equal(a.alone().length, 1, "one answer to both");
  assert.equal(from("Mine").length, 0, "nobody in the main chat asked for that one");
  const venue = await a.it.connect(`/${named("Venue").id}`);
  assert.equal(venue.messages.at(-1).state, "cut");
  assert.match(venue.text(), /^word word/);

  const count = a.page.messages.length;
  await restart(); await sleep(AWAKE); await restart(); await a.open(); assert.ok(await a.quiet());
  assert.equal(a.page.messages.length, count, "and never again");
  assert.equal(named("Mine").state, "failed");
});

test("what it was told while it was busy isn't waited for in vain", { timeout: 90_000 }, async () => {
  a.main = NOTED;
  await busy("Band");
  const { id } = named("Band");
  a.main = (m) => (/also$/.test(said(m)) ? { tool: "chat_tell", input: { chat: id, text: "And the price" } } : { text: "Noted." });
  a.page.send("also"); await a.page.done();
  await restart(); await a.open();
  await until("it hears", () => from("Band").length === 1, 40_000);
  const band = await a.it.connect(`/${id}`);
  assert.deepEqual(band.messages.map((m) => m.state), ["done", "cut", "queued"]);
  a.other = () => ({ text: "All of it is done." });
  a.main = (m) => (/go on$/.test(said(m)) ? { tool: "chat_tell", input: { chat: id, text: "Go on" } } : { text: "Noted." });
  a.page.send("go on"); await a.page.done();
  await until("it hears of the rest as well", () => from("Band").length === 2);
  assert.match(a.page.text(from("Band")[1]), /All of it/);
});

test("it still waits after Stop, when its own answer was cut off, and when it's switched off", { timeout: 200_000 }, async () => {
  const hears = async (name) => { await restart(); await a.open(); await until("it hears", () => from(name).length === 1, 40_000); assert.ok(await a.quiet()); };
  a.main = NOTED;
  await busy("Food");
  a.main = LONG; a.page.send("a story"); await until("it writes", () => a.page.text().length > 20); a.page.say({ t: "stop" }); await until("stopped", () => a.page.messages.at(-1).state === "stopped");
  const before = a.alone().length;
  a.main = NOTED;
  await hears("Food");
  assert.equal(a.alone().length, before);
  assert.deepEqual(a.page.acts, { on: true, rests: true });

  // One is done, so it goes on by itself. In the middle of that, and of the other one, the server goes away.
  a.main = NOTED;
  await busy("Slow");
  a.other = NOTED; a.main = starts(["Quick"], LONG);
  await a.go();
  await until("it goes on by itself", () => a.alone().length === before + 1 && a.page.text().length > 20, 20_000);
  await sleep(900);
  a.main = NOTED;
  await hears("Slow");
  assert.equal(a.alone().at(-1).state, "cut");
  assert.equal(a.alone().length, before + 1);
  assert.equal(a.page.acts.rests, true);

  a.page.say({ t: "acts", on: false }); await until("it's off", () => a.page.acts.on === false);
  await busy("Off");
  await hears("Off");
  assert.equal(a.alone().length, before + 1);
  a.page.say({ t: "acts", on: true }); await until("it's on", () => a.page.acts.on);
});

test("one that somebody has stopped or deleted doesn't wake it", { timeout: 120_000 }, async () => {
  a.main = NOTED;
  await busy("Halted", "Deleted");
  const before = a.alone().length, halted = await a.it.connect(`/${named("Halted").id}`);
  halted.say({ t: "stop" }); a.list.say({ t: "delete", id: named("Deleted").id });
  await until("both are over", () => from("Halted").length && from("Deleted").length);
  await restart(); await a.open(); await sleep(AWAKE);
  assert.equal(from("Halted").length, 1); assert.equal(from("Deleted").length, 1);
  assert.equal(a.alone().length, before);
});
