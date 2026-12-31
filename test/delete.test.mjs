// Deleting a chat, on a real workerd.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { demo, sleep, until } from "./lib.mjs";

let it, list, main;
before(async () => { it = await demo({ vars: { CHAT_AGENT: "scripted" } }); list = await it.connect(""); main = await it.connect("/main"); });
after(() => it.stop());
/** What the server has on disk of all the chats, as text. */
const disk = () => { const all = []; (function walk(folder) { for (const e of readdirSync(folder, { withFileTypes: true })) if (e.isDirectory()) walk(join(folder, e.name)); else if (folder.endsWith("-Chat")) all.push(readFileSync(join(folder, e.name), "latin1")); })(it.data); return all.join("\n"); };

test("everything in it goes: messages, files, and what a search finds", async () => {
  const page = await it.chat(list, "Secret plans", "the unicorn walks at dawn");
  const file = await (await fetch(`${it.base}/chat/files/${page.id}?name=a.txt`, { method: "POST", headers: { "content-type": "text/plain" }, body: "pegasus ".repeat(1000) })).json();
  assert.equal((await fetch(`${it.base}/chat/files/${page.id}/${file.id}`)).status, 200);
  assert.equal((await it.find(list, "unicorn")).hits.length, 1);
  const other = await it.connect("");
  list.say({ t: "delete", id: page.id });
  await until("every window hears of it", () => [list, other].every((l) => l.frames.some((f) => f.t === "gone" && f.id === page.id)));
  await until("its own connection ends", () => page.closed);
  assert.equal((await fetch(`${it.base}/chat/files/${page.id}/${file.id}`)).status, 404);
  assert.deepEqual((await it.find(list, "unicorn")).hits, []);
  await assert.rejects(it.connect(`/${page.id}`));
  assert.ok(!(await it.connect("")).chats.some((c) => c.id === page.id));
});

test("a chat that is answering stops, and nothing of it comes back", async () => {
  const page = await it.chat(list, "Busy");
  page.send("Tell me"); await until("it writes", () => page.text().length > 20 && page.messages.at(-1).state === "working");
  list.say({ t: "delete", id: page.id });
  await until("it's gone", () => page.closed);
  await sleep(1500);
  await assert.rejects(it.connect(`/${page.id}`));
  assert.ok(!list.chats.some((c) => c.id === page.id));
});

test("renaming, telling and putting away a deleted chat doesn't bring it back", async () => {
  const page = await it.chat(list, "Old", "hello");
  for (const m of [{ t: "delete" }, { t: "rename", name: "New" }, { t: "archive", archived: false }, { t: "delete" }]) list.say({ ...m, id: page.id });
  await until("it's gone", () => page.closed);
  await sleep(300);
  await assert.rejects(it.connect(`/${page.id}`));
  assert.ok(!(await it.connect("")).chats.some((c) => c.id === page.id));
});

test("the main chat stays, whoever asks", async () => {
  main.send("hello"); await main.done();
  list.say({ t: "delete", id: "main" });
  await sleep(300);
  const again = await it.connect("/main");
  assert.equal(again.messages.length, main.messages.length);
});

test("the main chat hears when one that it waits for was deleted, and doesn't act on that", async () => {
  main.send("start Doomed: ask what it costs"); await main.done();
  const { id } = await until("it's there", () => list.chats.find((c) => c.name === "Doomed"));
  list.say({ t: "delete", id });
  const said = await until("main hears", () => main.messages.find((m) => m.from.kind === "chat" && m.from.id === id), 10_000);
  // Deleting can come after it was done. Then main has the result, and nothing more is said.
  assert.match(main.text(said), /deleted before it was done|nothing to report/);
});

test("nothing of it is left after a restart, not even on the disk", async () => {
  await it.halt();
  { const all = disk(); assert.ok(all.length); assert.ok(!all.includes("unicorn walks")); assert.ok(!all.includes("pegasus")); }
  await it.start();
  list = await it.connect("");
  assert.deepEqual((await it.find(list, "unicorn")).hits, []);
  assert.ok(!list.chats.some((c) => ["Secret plans", "Busy", "Old", "New"].includes(c.name)));
});
