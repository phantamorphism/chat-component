// What each person has read, where several share their chats, on a real workerd.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { demo, sleep, until } from "./lib.mjs";

let it;
before(async () => { it = await demo({ main: "test/shared.ts" }); });
after(() => it.stop());
/** Somebody's list. Each test has a desk of its own. */
const list = async (who) => {
  const page = await it.connect("", { pass: who });
  return Object.assign(page, {
    who, of: (id) => page.chats.find((c) => c.id === id),
    fresh: (id) => { const c = page.of(id); return c.seq > c.read; },
    /** What the page does when somebody looks at the end of a chat. */
    look: async (id) => { page.say({ t: "read", id, seq: page.of(id).seq }); await until(`${who} has read it`, () => !page.fresh(id)); },
  });
};
const chat = async (on, text, name = "Venue") => {
  const id = crypto.randomUUID();
  on.say({ t: "new", id, name }); await until("it's in the list", () => on.of(id));
  const page = Object.assign(await it.connect(`/${id}`, { pass: on.who }), { id });
  if (text) { page.send(text); await page.done(); }
  return page;
};
/** Everybody's list knows the last message. */
const level = (page, ...lists) => until("the lists know it", () => lists.every((l) => l.of(page.id)?.seq === page.messages.at(-1).seq && l.of(page.id).state === "idle"));

test("what one person reads is still new to the other, and nobody hears what somebody else has read", async () => {
  const ann = await list("one.ann"), ben = await list("one.ben"), page = await chat(ann, "hello");
  await level(page, ann, ben);
  assert.ok(ann.fresh(page.id) && ben.fresh(page.id));
  const heard = ben.frames.length;
  await ann.look(page.id); await sleep(200);
  assert.ok(ben.fresh(page.id));
  assert.equal(ben.frames.length, heard);
  // And it stays so when something else happens there, and when they come back.
  ann.say({ t: "rename", id: page.id, name: "Hall" });
  await until("both hear of that", () => [ann, ben].every((l) => l.of(page.id).name === "Hall"));
  for (const [who, fresh] of [["one.ann", false], ["one.ben", true]]) assert.equal((await list(who)).fresh(page.id), fresh, who);
  await ben.look(page.id);
  page.send("more"); await page.done(); await level(page, ann, ben);
  assert.ok(ann.fresh(page.id) && ben.fresh(page.id));
});

test("somebody with two windows reads in both at once", async () => {
  const ann = await list("two.ann"), again = await list("two.ann"), ben = await list("two.ben"), page = await chat(ann, "hello");
  await level(page, ann, again, ben);
  await again.look(page.id);
  await until("the other window knows", () => !ann.fresh(page.id));
  // A window that is behind takes nothing back.
  ann.say({ t: "read", id: page.id, seq: 1 }); await sleep(200);
  assert.ok(!(await list("two.ann")).fresh(page.id));
  assert.ok(ben.fresh(page.id));
});

test("somebody new finds only what nobody has read yet, and from then on what is new to them", async () => {
  const ann = await list("new.ann"), old = await chat(ann, "long ago"), open = await chat(ann, "just now", "Printing");
  await level(old, ann); await level(open, ann);
  await ann.look(old.id);
  const ben = await list("new.ben");
  assert.deepEqual([old, open].map((c) => ben.fresh(c.id)), [false, true]);
  old.send("and now"); await old.done();
  const later = await chat(ann, "later", "Later");
  await level(old, ann, ben); await level(later, ann, ben);
  await ann.look(old.id); await ann.look(later.id);
  assert.deepEqual([old, later].map((c) => (ben.fresh(c.id))), [true, true]);
  assert.deepEqual([old, later].map((c) => (ben.of(c.id).read > 0)), [true, false]);
  assert.ok((await list("new.ben")).fresh(later.id), "coming back isn't being new");
});

test("another version is only read by whoever has seen it", async () => {
  const ann = await list("edit.ann"), ben = await list("edit.ben"), cat = await list("edit.cat"), page = await chat(ann, "first");
  page.send("second"); await page.done(); await level(page, ann, ben, cat);
  const [one] = page.messages;
  await ann.look(page.id); await ben.look(page.id); // Cat hasn't seen this one
  page.edit(one, "first, but better"); await page.done(); await level(page, ann, ben, cat);
  const [better] = page.messages;
  assert.deepEqual([ann, ben, cat].map((l) => l.fresh(page.id)), [true, true, true]);
  await ann.look(page.id); await cat.look(page.id); // and Ben hasn't seen this one
  await page.turn(one.id); await level(page, ann, ben, cat);
  assert.deepEqual([ann, ben, cat].map((l) => l.fresh(page.id)), [false, false, true]);
  // The old version goes on, and has higher numbers now than the new one.
  page.send("third"); await page.done(); await level(page, ann, ben, cat);
  await ben.look(page.id);
  await page.turn(better.id); await level(page, ann, ben, cat);
  assert.deepEqual([ann, ben, cat].map((l) => l.fresh(page.id)), [false, true, false]);
  await page.turn(one.id); await level(page, ann, ben, cat);
  assert.deepEqual([ann, ben, cat].map((l) => l.fresh(page.id)), [true, false, true]);
  assert.deepEqual(await Promise.all(["ann", "ben", "cat"].map(async (who) => (await list(`edit.${who}`)).fresh(page.id))), [true, false, true]);
});

test("a desk of one's own is as it was", async () => {
  const ann = await list("own.ann"), ben = await list("own.ben"), page = await chat(ann, "hello");
  await level(page, ann);
  assert.ok(ann.fresh(page.id)); assert.deepEqual(ben.chats.map((c) => c.id), ["main"]);
  await ann.look(page.id);
  const [one] = page.messages;
  page.edit(one, "hello again"); await page.done(); await level(page, ann);
  assert.ok(ann.fresh(page.id));
  await ann.look(page.id);
  await page.turn(one.id); await level(page, ann);
  assert.ok(!ann.fresh(page.id));
});

const desks = () => { const all = []; (function walk(folder) { for (const e of readdirSync(folder, { withFileTypes: true })) if (e.isDirectory()) walk(join(folder, e.name)); else if (folder.endsWith("-Desk") && e.name.endsWith(".sqlite")) all.push(join(folder, e.name)); })(it.data); return all; };
/** Opens each desk's database while nothing runs, and starts again. */
const between = async (look) => { await it.halt(); let n = 0; for (const path of desks()) { const db = new DatabaseSync(path); if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'reads'").get()) { n++; look(db); } db.close(); } await it.start(); return n; };

test("with a chat goes who has read it", async () => {
  const ann = await list("gone.ann"), page = await chat(ann, "hello");
  await level(page, ann); await ann.look(page.id);
  ann.say({ t: "delete", id: page.id }); await until("it's gone", () => !ann.of(page.id));
  ann.say({ t: "read", id: page.id, seq: 2 }); await sleep(200);
  const left = [];
  assert.ok(await between((db) => left.push(...db.prepare("SELECT chat FROM reads").all().map((r) => r.chat))) > 0);
  assert.ok(left.includes("main")); assert.ok(!left.includes(page.id));
});

test("a desk from before this keeps what it had as read, for everybody, also in versions that aren't on show", async () => {
  const ann = await list("was.ann"), read = await chat(ann, "read"), open = await chat(ann, "not read", "Printing");
  const [one] = read.messages;
  read.edit(one, "read, and edited"); await read.done();
  await level(read, ann); await level(open, ann); await ann.look(read.id);
  await between((db) => db.exec("DROP TABLE reads")); // that is all that was different
  const now = await list("was.ann"), ben = await list("was.ben");
  for (const l of [now, ben]) assert.deepEqual([read, open].map((c) => l.fresh(c.id)), [false, true], l.who);
  const page = Object.assign(await it.connect(`/${read.id}`, { pass: "was.ann" }), { id: read.id });
  await page.turn(one.id); await level(page, now, ben);
  for (const l of [now, ben]) assert.ok(!l.fresh(read.id), l.who);
  await now.look(open.id); await sleep(200);
  assert.ok(ben.fresh(open.id));
});
