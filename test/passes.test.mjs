// People whose pass runs out, on a real workerd.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { demo, sleep, until } from "./lib.mjs";

let it;
before(async () => { it = await demo({ main: "test/passes.ts" }); });
after(() => it.stop());

test("a connection ends with the pass, and the main chat does nothing by itself after that", { timeout: 60_000 }, async () => {
  const ends = Date.now() + 3200, page = await it.connect("/main", { pass: String(ends) });
  let closed = 0;
  page.socket.onclose = ({ code }) => { closed = code; };
  page.send("start Venue: ask");
  await page.done();
  await sleep(ends - Date.now() + 200);
  page.send("Too late");
  await until("the connection ends", () => closed === 4401);
  await assert.rejects(it.connect("/main", { pass: String(ends) }));
  await sleep(4000);
  const again = await it.connect("/main", { pass: String(Date.now() + 60_000) });
  assert.ok(again.messages.some((m) => m.from.name === "Venue"), "the result is there");
  assert.ok(!again.messages.some((m) => m.alone || /Too late/.test(JSON.stringify(m))));
  assert.deepEqual(again.acts, { on: true, rests: true });
  // Whoever comes back with a new pass and writes has it all going again.
  again.send("start Printing: ask"); await again.done();
  await until("it goes on", () => again.messages.some((m) => m.alone && m.state === "done"));
});
test("tools hear for whom and for what they are, and when the answer is over", async () => {
  const said = await (await fetch(`${it.base}/over`)).json();
  assert.ok(said.includes("main Scripted demo true"), said.join());
  assert.equal(said.length, new Set(said).size + said.filter((s) => s.startsWith("main ")).length - 1);
});
