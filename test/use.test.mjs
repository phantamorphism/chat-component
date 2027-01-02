// How much somebody uses, and what happens when that is limited. On a real workerd, with a stand-in for the model that says what each request took.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { isMain, results, said, starts } from "./acting.mjs";
import { demo, model, sleep, until } from "./lib.mjs";

let it, ai, answer, n = 0;
const vars = () => ({ CHAT_AGENT: "anthropic", ANTHROPIC_API_KEY: "sk-ant-api03-test", ANTHROPIC_BASE_URL: ai.address });
before(async () => { ai = await model((m) => answer(m)); it = await demo({ main: "test/limited.ts", vars: vars() }); });
after(async () => { await it.stop(); ai.stop(); });

/** Somebody new, so that no test counts what another has used. */
async function person(limits = [], account = "") {
  await fetch(`${it.base}/limits`, { method: "PUT", body: JSON.stringify(limits) });
  answer = () => ({ text: "Fine.", read: 100, wrote: 20 });
  const pass = `p${++n}${account && `.${account}`}`, list = await it.connect("", { pass });
  const chat = async (name = "One") => {
    const id = crypto.randomUUID();
    list.say({ t: "new", id, name });
    await until("it's in the list", () => list.chats.some((c) => c.id === id));
    return Object.assign(await it.connect(`/${id}`, { pass }), { id });
  };
  const counts = (what, expected) => until(what, () => { try { assert.deepEqual(list.today(), expected); return true; } catch { return false; } }).catch(() => assert.deepEqual(list.today(), expected));
  return { pass, list, chat, counts, main: () => it.connect("/main", { pass }) };
}
const slow = () => ({ text: "word ".repeat(400), slow: 30, read: 100, wrote: 400 });
const limit = (more) => [{ per: "day", ...more }];

test("without a limit everything is counted and nothing is stopped", async () => {
  const p = await person(), page = await p.chat();
  assert.deepEqual(p.list.today(), { answers: 0, tokens: 0, cost: 0 });
  page.send("Hi"); await page.done();
  await p.counts("one answer", { answers: 1, tokens: 120, cost: 0.14 });
  answer = (m) => (results(m).length ? { text: "Seen it.", read: 300, wrote: 10 } : { tool: "look", input: {}, read: 200, wrote: 5 });
  page.send("Look"); await page.done();
  await p.counts("each request of an answer counts", { answers: 2, tokens: 635, cost: 0.67 });
  const again = await it.connect("", { pass: p.pass });
  assert.deepEqual(again.today(), p.list.today());
  assert.deepEqual(again.use.spans.map((s) => [s.per, s.most]), [["day", undefined], ["month", undefined]]);
  assert.equal((await person()).list.today().answers, 0, "nobody else's");
});

test("after the last answer there is none, in no chat, and what was written is kept until there is", async () => {
  const p = await person(limit({ answers: 2 })), one = await p.chat(), two = await p.chat("Two");
  one.send("First"); await one.done(); two.send("Second"); await two.done();
  const asked = ai.asked.length;
  one.send("Third");
  assert.equal((await one.done("failed")).error, "The limit of 2 answers a day is reached.");
  await sleep(200);
  assert.equal(ai.asked.length, asked, "no model was asked");
  assert.equal(p.list.today().answers, 2, "what was refused doesn't count");
  // Trying again is no way around it, and takes nothing away.
  one.say({ t: "retry" }); await sleep(300);
  assert.deepEqual(one.said(), ["person: First", "agent: Fine.", "person: Third", "agent: "]);
  assert.equal(ai.asked.length, asked);
  // The host allows more, and the same message gets its answer.
  await fetch(`${it.base}/limits`, { method: "PUT", body: JSON.stringify(limit({ answers: 3 })) });
  one.say({ t: "retry" });
  await until("it's answered", () => one.messages.at(-1).state === "done");
  await until("the page knows the new limit", () => p.list.use.spans[0].most.answers === 3);
});

test("of two that begin at the same moment only one gets the last answer", async () => {
  const p = await person(limit({ answers: 1 })), pages = await Promise.all([p.chat("A"), p.chat("B"), p.chat("C")]);
  for (const page of pages) page.send("Hi");
  await until("all have ended", () => pages.every((page) => ["done", "failed"].includes(page.messages.at(-1)?.state) && page.messages.length === 2));
  assert.deepEqual(pages.map((page) => page.messages.at(-1).state).sort(), ["done", "failed", "failed"]);
});

test("tokens that are used up in the middle of an answer end it before the model is asked again", async () => {
  const p = await person(limit({ tokens: 2500 })), page = await p.chat(), asked = ai.asked.length;
  answer = () => ({ tool: "look", input: {}, read: 990, wrote: 10 });
  page.send("Look for ever");
  const end = await page.done("failed");
  assert.equal(end.error, "The limit of 2.5K tokens a day was reached in the middle of this.");
  assert.equal(ai.asked.length - asked, 3);
  assert.equal(end.parts.filter((x) => x.type === "step").length, 2, "what it has done is still there");
  await p.counts("all three", { answers: 1, tokens: 3000, cost: 3.03 });
  page.send("And now?"); assert.match((await page.done("failed")).error, /is reached\.$/);
});

test("what was stopped or edited away counts, and so does what the server went away from", { timeout: 60_000 }, async () => {
  const p = await person(limit({ answers: 50 })), page = await p.chat();
  answer = slow;
  const writing = () => until("it writes", () => page.messages.at(-1)?.state === "working" && page.text().length > 100);
  page.send("A story"); await writing(); page.say({ t: "stop" }); await page.done("stopped");
  await until("it has said what it took", () => p.list.today().tokens > 100);
  const stopped = p.list.today();
  assert.equal(stopped.answers, 1);
  assert.ok(stopped.tokens > 120 && stopped.tokens < 400, `as far as it got: ${stopped.tokens}`);

  page.send("Another"); await writing();
  page.edit(page.messages.find((m) => m.id === page.sent), "Yet another");
  await until("both count", () => p.list.today().answers === 3);
  await until("with what the first one took", () => p.list.today().tokens > stopped.tokens + 120);
  await writing(); await sleep(900);

  const before = p.list.today();
  await it.halt(); await it.start();
  await it.connect(`/${page.id}`, { pass: p.pass });
  await until("the one that was cut off", async () => { const { tokens, answers } = (await it.connect("", { pass: p.pass })).today(); assert.equal(answers, 3); return tokens > before.tokens + 100; });
});

test("a limit holds across a restart, and for a chat that is deleted nothing is given back", { timeout: 60_000 }, async () => {
  const p = await person(limit({ answers: 1 })), page = await p.chat();
  page.send("Hi"); await page.done();
  p.list.say({ t: "delete", id: page.id }); await until("it's gone", () => !p.list.chats.some((c) => c.id === page.id));
  await it.halt(); await it.start();
  await fetch(`${it.base}/limits`, { method: "PUT", body: JSON.stringify(limit({ answers: 1 })) });
  const main = await p.main();
  main.send("Hi"); assert.match((await main.done("failed")).error, /^The limit of 1 answer a day is reached/);
});

test("chats that the main chat starts count as well, and when there is nothing left it can't start any", { timeout: 60_000 }, async () => {
  const p = await person(limit({ answers: 3 })), main = await p.main();
  const own = starts(["Venue"]);
  answer = (m) => (isMain(m) ? own(m) : { text: "It costs 400." });
  main.send("go"); await main.done();
  await until("main goes on by itself", () => main.messages.some((m) => m.alone && m.state === "done"), 20_000);
  await until("all three", () => p.list.today().answers === 3);

  const q = await person(limit({ answers: 1 })), other = await q.main();
  let refused = "";
  answer = (m) => { const last = results(m).at(-1); if (last) refused = JSON.stringify(last); return last ? { text: "I can't." } : { tool: "chat_start", input: { name: "More", text: "More" } }; };
  other.send("go"); await other.done();
  assert.match(refused, /The limit of 1 answer a day is reached, so no chat can answer/);
  assert.equal(q.list.chats.length, 1);
});

test("people who share an account share what there is", async () => {
  const ann = await person(limit({ answers: 2 }), "team"), bob = await person(limit({ answers: 2 }), "team");
  const a = await ann.chat(), b = await bob.chat();
  a.send("Hi"); await a.done(); b.send("Hi"); await b.done();
  a.send("More"); await a.done("failed");
  await ann.counts("both", { answers: 2, tokens: 240, cost: 0.28 });
  assert.equal(ann.list.use.shared, true);
});

test("money is counted with the host's prices, and where there is none an answer ends or doesn't begin", { timeout: 60_000 }, async () => {
  const p = await person(limit({ cost: 0.2 })), page = await p.chat();
  page.send("Hi"); await page.done(); page.send("Again"); await page.done();
  page.send("Once more"); assert.equal((await page.done("failed")).error, "The limit of $0.20 a day is reached.");

  const q = await person(limit({ cost: 5 })), other = await q.chat();
  other.say({ t: "pick", pick: { agent: "anthropic", model: "claude-new" } });
  other.send("Hi"); assert.match((await other.done("failed")).error, /^There is no price here for claude-new/);

  const host = await demo({ main: "test/limited.ts", vars: { ...vars(), NO_PRICE: "1", LIMITS: JSON.stringify(limit({ cost: 5 })) } });
  try {
    const asked = ai.asked.length, main = await host.connect("/main", { pass: "eve" });
    main.send("Hi"); assert.match((await main.done("failed")).error, /^Claude doesn't say what it costs/);
    assert.equal(ai.asked.length, asked);
  } finally { await host.stop(); }
});

test("what fails before anything came of it doesn't count, and an agent that says nothing is counted by what was written", async () => {
  const p = await person(limit({ answers: 1 })), page = await p.chat();
  answer = () => ({ refuse: 400 });
  page.send("Hi"); await page.done("failed");
  await p.counts("nothing", { answers: 0, tokens: 0, cost: 0 });
  page.say({ t: "pick", pick: { agent: "scripted", model: null } });
  page.send("Hi"); await page.done();
  await until("it's counted", () => p.list.today().tokens > 3);
  assert.equal(p.list.today().answers, 1);
});

test("a limit that isn't a number is an error, and nobody gets in without one", async () => {
  const p = await person([{ per: "day", cost: null }]), page = await p.chat();
  const asked = ai.asked.length;
  page.send("Hi"); assert.match((await page.done("failed")).error, /cost per day has to be a number/);
  assert.equal(ai.asked.length, asked);
});
