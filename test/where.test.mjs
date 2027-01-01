// Under which names the demo answers: those of this machine, and the one that Cell gives it in a browser.
import assert from "node:assert/strict";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { demo } from "./lib.mjs";

let it;
before(async () => { it = await demo({ vars: { CHAT_AGENT: "scripted" } }); });
after(() => it?.stop());

const ask = (name, path, { method = "GET", origin } = {}) => new Promise((done, fail) => {
  const { port } = new URL(it.base);
  request({ host: "127.0.0.1", port, path, method, headers: { host: `${name}:${port}`, ...(origin && { origin: `http://${origin}:${port}` }) } }, (r) => { r.resume(); done(r.statusCode); }).on("error", fail).end(method === "PUT" ? "Changed" : undefined);
});
const CELL = "phantamorphism.chat-component.feature-a.cell.localhost";

test("it answers under this machine's names and under its own in Cell", async () => {
  for (const name of ["localhost", "127.0.0.1", CELL]) for (const path of ["/", "/note", "/chat/me"]) assert.equal(await ask(name, path), 200, name + path);
  assert.equal(await ask(CELL, "/note", { method: "PUT", origin: CELL }), 200);
});

test("and under no other, nor for another app's page", async () => {
  for (const name of ["elsewhere.test", "cell.localhost", "dev.example.other.feature-a.cell.localhost", `${CELL}.elsewhere.test`, `x.${CELL}`, "phantamorphismxchat-component.feature-a.cell.localhost", "phantamorphism.chat-component.a.b.cell.localhost"]) {
    assert.equal(await ask(name, "/"), 403, name);
    assert.notEqual(await ask(name, "/chat/me"), 200, name);
  }
  for (const origin of ["dev.example.other.feature-a.cell.localhost", "cell.localhost"]) {
    assert.equal(await ask(CELL, "/note", { method: "PUT", origin }), 403, origin);
    assert.equal(await ask(CELL, "/chat/me", { origin }), 403, origin);
  }
});
