// What keeps the main chat from going on for ever by itself, on a real workerd.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { acting, results, said, starts, textOf } from "./acting.mjs";
import { demo, sleep, until } from "./lib.mjs";

let a;
before(async () => { a = await acting(); });
after(() => a.stop());

test("two that keep each other busy come to an end, and go on when somebody writes", { timeout: 90_000 }, async () => {
  let id;
  const before = a.alone().length;
  a.main = starts(["Pong"], (m) => { id ??= /chat="Pong" id="([\w-]+)"/.exec(said(m))?.[1]; return id ? { tool: "chat_tell", input: { chat: id, text: "And now?" } } : { text: "Fine." }; });
  await a.go();
  await until("it rests", () => a.page.acts.rests, 60_000);
  assert.equal(a.alone().length - before, 5);
  assert.ok(await a.quiet());
  assert.equal((await a.it.connect("/main")).acts.rests, true, "a page that opens later knows it as well");
  a.main = () => ({ text: "Enough." });
  a.page.send("Stop it"); await a.page.done();
  assert.equal(a.page.acts.rests, false);
  assert.match(said(a.asked()), /<result chat="Pong"[^]*Stop it/, "what had come in goes along");
});

test("by itself it gives out only so much", { timeout: 60_000 }, async () => {
  let given = 0, refused = "";
  a.main = starts(["Seed"], () => ({ tool: "chat_start", input: { name: "More", text: "More" } }));
  const own = a.main;
  a.main = (m) => { const last = results(m).at(-1); if (!last || !a.alone().some((a) => a.state === "working")) return own(m); if (last.is_error) { refused = textOf(last.content); return { text: "That's all." }; } given++; return { tool: "chat_start", input: { name: "More", text: "More" } }; };
  a.other = (m) => (/More/.test(said(m)) ? { text: "word ".repeat(400), slow: 50 } : { text: "Done." });
  await a.go();
  await until("it was refused", () => refused, 30_000);
  assert.equal(given, 10);
  assert.match(refused, /until the person writes again/);
  // Whoever is still at it is stopped, one by one.
  a.main = () => ({ text: "Fine." });
  for (const chat of a.list.chats.filter((c) => c.name === "More")) a.list.say({ t: "delete", id: chat.id });
  await until("they are gone", () => !a.list.chats.some((c) => c.name === "More"));
  await sleep(4000);
});

test("it doesn't go on after it has failed by itself", { timeout: 60_000 }, async () => {
  const before = a.alone().length;
  a.main = starts(["Alpha", "Beta"], () => ({ text: "", stop: "refusal" }));
  a.other = (m) => (/Beta/.test(said(m)) ? { text: "word ".repeat(100), slow: 60 } : { text: "Done." });
  await a.go();
  await until("it failed", () => a.alone().length === before + 1 && a.alone().at(-1).state === "failed", 30_000);
  await until("the other one is done", () => a.page.messages.some((m) => m.from.name === "Beta"), 20_000);
  assert.ok(await a.quiet());
  assert.equal(a.alone().length, before + 1);
  assert.equal(a.page.acts.rests, true);
});

test("somebody can switch it off, also for later, and what came in meanwhile isn't taken up again", { timeout: 60_000 }, async () => {
  assert.equal(a.page.acts.on, true);
  a.page.say({ t: "acts", on: false });
  await until("it's off", () => a.page.acts.on === false);
  await a.it.halt(); await a.it.start();
  await a.open();
  assert.deepEqual(a.page.acts, { on: false, rests: false });
  const before = a.alone().length;
  a.main = starts(["Quiet"]);
  await a.go();
  await until("main hears", () => a.page.messages.some((m) => m.from.name === "Quiet"));
  assert.ok(await a.quiet());
  assert.doesNotMatch(textOf(a.asked().system), /nobody has written/);
  a.page.say({ t: "acts", on: true });
  await until("it's on", () => a.page.acts.on);
  assert.ok(await a.quiet());
  assert.equal(a.alone().length, before);
});
