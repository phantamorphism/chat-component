// The server as a page sees it, on a real workerd.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { demo, sleep, until } from "./lib.mjs";

let it, list, main;
before(async () => { it = await demo({ vars: { CHAT_AGENT: "scripted" } }); list = await it.connect(""); main = await it.connect("/main"); });
after(() => it.stop());
const pick = (page) => page.say({ t: "pick", pick: { agent: "scripted", model: null } });

test("there is a main chat from the start, and it answers a piece at a time", async () => {
  assert.deepEqual(list.chats.map((c) => [c.id, c.main]), [["main", true]]);
  pick(main);
  main.send("Hello", { context: { label: "Launch note", text: "the text" } });
  const answer = await main.done();
  assert.match(main.text(answer), /no model behind this/);
  assert.ok(main.frames.filter((f) => f.t === "add").length > 20);
  assert.deepEqual(main.messages[0].parts.map((p) => p.type), ["context", "text"]);
});

test("sending the same message twice is sending it once", async () => {
  const id = main.send("Once"), count = main.messages.length;
  main.send("Once", { id }); await main.done(); main.send("Once", { id }); await sleep(300);
  assert.equal(main.messages.filter((m) => m.id === id).length, 1);
  assert.equal(main.messages.length, count + 2);
});

test("the main chat starts others, and hears what comes of it", async () => {
  main.send("start Venue: ask what the hall costs; start Printing: find a price");
  const answer = await main.done();
  assert.deepEqual(answer.parts.filter((p) => p.type === "chat").map((p) => p.name), ["Venue", "Printing"]);
  await until("both report", () => main.messages.filter((m) => m.from.kind === "chat").length === 2);
  const venue = list.chats.find((c) => c.name === "Venue"), page = await it.connect(`/${venue.id}`);
  assert.deepEqual(page.messages.map((m) => m.from.kind), ["chat", "agent"]);
  assert.equal(venue.state, "idle");
  assert.match(page.text(), /A model would work on “ask what the hall costs”/);
  assert.ok(venue.seq > venue.read);
  list.say({ t: "read", id: venue.id, seq: venue.seq });
  await until("it is read", () => list.chats.find((c) => c.id === venue.id).read === venue.seq);
});

test("a chat that isn't the main one can't start others", async () => {
  const id = crypto.randomUUID();
  list.say({ t: "new", id, name: "Mine" });
  await until("it's in the list", () => list.chats.some((c) => c.id === id));
  const page = await it.connect(`/${id}`);
  pick(page); page.send("start Another: do it"); await page.done();
  await sleep(300);
  assert.ok(!list.chats.some((c) => c.name === "Another"));
});

test("a question waits for its answer, a tool changes the note, and the page hears of it", async () => {
  main.send('put "Book the band" in the note');
  const question = await until("it asks", () => main.messages.at(-1).parts.find((p) => p.type === "question" && p.answer === undefined));
  await until("the list says so", () => list.chats[0].state === "waiting");
  main.say({ t: "answer", question: question.id, text: "At the top" });
  await main.done();
  assert.match(await fetch(`${it.base}/note`).then((r) => r.text()), /^Launch, 14 March\n\n- Book the band/);
  assert.ok(main.frames.some((f) => f.t === "host" && f.name === "note-changed"));
});

test("what is written during an answer goes along with the next one, and Stop stops", async () => {
  main.send("Tell me"); await until("it writes", () => main.text().length > 20 && main.messages.at(-1).state === "working");
  const one = main.send("First thing"), two = main.send("Second thing");
  await until("they wait", () => [one, two].every((id) => main.messages.find((m) => m.id === id)?.state === "queued"));
  main.say({ t: "stop" });
  await until("stopped", () => main.messages.some((m) => m.state === "stopped"));
  await until("one answer to both", () => { const at = main.messages.findIndex((m) => m.id === two); return main.messages[at + 1]?.from.kind === "agent" && main.messages[at + 1].state === "done"; });
  assert.equal(main.messages.at(-1).from.kind, "agent");
});

test("a failure says what went wrong, and can be tried again", async () => {
  main.send("fail please");
  const failed = await main.done("failed");
  assert.equal(failed.error, "This is what it looks like when an answer fails.");
  main.say({ t: "retry" });
  const again = await until("another answer", () => { const m = main.messages.at(-1); return m.id !== failed.id && m.state === "failed" && m; });
  const fresh = await it.connect("/main");
  assert.ok(!fresh.messages.some((m) => m.id === failed.id));
  assert.ok(fresh.messages.some((m) => m.id === again.id));
});

test("files go up and come back, and a page never runs one", async () => {
  const up = (name, type, body) => fetch(`${it.base}/chat/files/main?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "content-type": type, origin: it.base }, body });
  const big = new Uint8Array(2_500_000).map((_, i) => i % 251), file = await (await up("a “b”.html", "text/html", big)).json();
  const back = await fetch(`${it.base}/chat/files/main/${file.id}`);
  assert.deepEqual(new Uint8Array(await back.arrayBuffer()), big);
  assert.match(back.headers.get("content-disposition"), /^attachment/);
  assert.equal(back.headers.get("content-type"), "application/octet-stream");
  assert.equal((await up("x", "text/plain", new Uint8Array(10 * 1024 * 1024 + 1))).status, 413);
  main.send("", { files: [file] });
  assert.match(main.text(await main.done()), /got your file/);
});

test("a page can ask whether there is a chat for somebody", async () => {
  assert.deepEqual(await (await fetch(`${it.base}/chat/me`)).json(), { id: "me", name: "Me" });
  assert.equal((await fetch(`${it.base.replace("localhost", "127.0.0.1")}/chat/me`, { headers: { origin: "http://elsewhere.test" } })).status, 403);
});

test("nobody gets in from another page, and no chat is there that nobody made", async () => {
  await assert.rejects(it.connect("", { origin: "http://evil.example" }));
  await assert.rejects(it.connect("/main", { origin: "http://evil.example" }));
  await assert.rejects(it.connect("/no-such-chat"));
  assert.equal((await fetch(`${it.base}/chat/files/main?name=x`, { method: "POST", headers: { origin: "http://evil.example" }, body: "x" })).status, 403);
});

test("everything is there after a restart, and an answer that was cut off says so", async () => {
  main.send("Tell me again"); await until("it writes", () => main.text().length > 40 && main.messages.at(-1).state === "working");
  const count = (await it.connect("/main")).messages.length;
  await sleep(900); // it's kept about once a second
  await it.halt(); await it.start();
  main = await it.connect("/main"); list = await it.connect("");
  assert.equal(main.messages.length, count);
  assert.equal(main.messages.at(-1).state, "cut");
  assert.ok(main.text().length > 0);
  assert.ok(list.chats.some((c) => c.name === "Venue"));
});
