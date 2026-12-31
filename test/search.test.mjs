// Looking through all the chats, on a real workerd.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { demo } from "./lib.mjs";

let it, list, venue, printing;
before(async () => {
  it = await demo({ vars: { CHAT_AGENT: "scripted" } });
  list = await it.connect("");
  [venue, printing] = await Promise.all([it.chat(list, "Venue", "The Café costs 400 on Saturday"), it.chat(list, "Printing", "programmes for the cafe")]);
});
after(() => it.stop());
const marked = (hit) => hit.text.filter((_, i) => i % 2);

test("it finds what was said in every chat, whatever the capitals and accents", async () => {
  const { hits, more } = await it.find(list, "CAFÉ");
  assert.deepEqual(new Set(hits.map((h) => h.chat)), new Set([venue.id, printing.id]));
  assert.equal(more, false);
  const hit = hits.find((h) => h.chat === venue.id);
  assert.deepEqual([hit.message, hit.from.kind, marked(hit)], [venue.sent, "person", ["Café"]]);
  assert.equal(hit.seq, venue.messages.find((m) => m.id === venue.sent).seq);
});
test("all of the words have to be in one message", async () => {
  assert.deepEqual((await it.find(list, "saturday cafe")).hits.map((h) => h.chat), [venue.id]);
  assert.deepEqual((await it.find(list, "saturday programmes")).hits, []);
});
test("nothing special is special: signs that mean something to a database are only text", async () => {
  for (const text of ["%", "_", "' OR 1=1 --", "\\", '{"type"', "   "]) assert.deepEqual((await it.find(list, text)).hits, [], text);
});
test("what is found is limited, newest first, and it says that there is more", async () => {
  for (let i = 0; i < 6; i++) { venue.send(`needle ${i}`); await venue.done(); }
  const { hits, more } = await it.find(list, "needle");
  assert.equal(more, true);
  assert.equal(hits.length, 5);
  assert.deepEqual(hits.map((h) => h.at), hits.map((h) => h.at).sort((a, b) => b - a));
  assert.match(hits[0].text.join(""), /5$/);
});
test("a chat that was put away is found too", async () => {
  list.say({ t: "archive", id: printing.id, archived: true });
  assert.deepEqual((await it.find(list, "programmes")).hits.map((h) => h.chat), [printing.id]);
});
