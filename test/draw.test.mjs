// The chat keeps up in a window that another one covers. Browsers stop giving frames to such a window, so here none ever comes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { JSDOM, VirtualConsole } from "jsdom";
import { palette } from "../scripts/palette.mjs";
import { sleep, until } from "./lib.mjs";

const { outputFiles: [{ text }] } = await build({ entryPoints: ["src/ui/index.ts"], bundle: true, format: "iife", target: "es2024", write: false, loader: { ".css": "text" }, plugins: [palette] });
const CHATS = ["main", "venue"].map((id, i) => ({ id, name: ["Main", "Venue"][i], main: !i, state: "idle", at: 1, last: "", seq: 0, read: 0, archived: false }));

/** A page with an open chat in it, and a server that says what the test says. frames: whether the browser draws. */
async function page(t, { frames, use }) {
  const problems = [], virtualConsole = new VirtualConsole().on("jsdomError", (e) => problems.push(e.message));
  const { window } = new JSDOM("<body></body>", { url: "http://localhost/", runScripts: "outside-only", virtualConsole }), { document } = window, wires = [], asked = [];
  t.after(() => { document.querySelector("chat-box").remove(); window.close(); assert.deepEqual(problems, []); });
  window.requestAnimationFrame = frames ? (run) => window.setTimeout(run, 1) : () => 1;
  window.cancelAnimationFrame = frames ? (id) => window.clearTimeout(id) : () => {};
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.matchMedia ??= () => ({ matches: false });
  window.CSSStyleSheet.prototype.replaceSync ??= () => {};
  window.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor(at) { wires.push(Object.assign(this, { path: new URL(at).pathname })); setTimeout(() => this.hear(this.path.endsWith("/live") ? { t: "desk", me: { id: "me", name: "Me" }, chats: CHATS, ...(use && { use }) } : { t: "open", messages: [], more: false, activity: null, agents: [{ name: "a", label: "Agent" }], needs: [], pick: { agent: null, model: null }, acts: { on: null, rests: false } })); }
    hear(frame) { this.onmessage?.({ data: JSON.stringify(frame) }); }
    send(data) { asked.push(JSON.parse(data)); }
    close() {}
  };
  window.eval(text);
  document.body.innerHTML = '<chat-box src="/chat" form="sidebar" open></chat-box><main></main>';
  const box = document.querySelector("chat-box"), root = box.shadowRoot;
  return { window, document, box, root, asked, log: () => root.querySelector(".log").textContent, title: () => root.querySelector(".title")?.textContent,
    wire: (id) => wires.findLast((w) => w.path.endsWith(`/${id}`)), list: () => wires.findLast((w) => w.path.endsWith("/live")) };
}
const answer = (words, state = "working") => ({ t: "message", message: { id: "m1", seq: 1, at: 1, from: { kind: "agent", name: "Agent" }, parts: [{ type: "text", text: words }], state } });

test("an answer shows while no frame comes, as it is written and when it's done", async (t) => {
  const p = await page(t, { frames: false });
  await until("the chat is there", () => p.title() === "Main", 3000);
  p.wire("main").hear(answer("The hall"));
  await until("the first words", () => /The hall/.test(p.log()), 3000);
  p.wire("main").hear({ t: "add", id: "m1", part: 0, text: " costs 300." });
  await until("the next ones", () => /The hall costs 300\./.test(p.log()), 3000);
  p.wire("main").hear(answer("The hall costs 300.", "done"));
  await until("that it's done", () => /Copy/.test(p.log()), 3000);
});
test("it can be renamed, and goes on after it was moved in the page, while no frame comes", async (t) => {
  const p = await page(t, { frames: false });
  await until("the chat is there", () => p.title() === "Main", 3000);
  p.box.chat = "venue";
  await until("the other chat", () => p.title() === "Venue", 3000);
  p.root.querySelector(".talk ui-menu").dispatchEvent(new p.window.CustomEvent("ui-open"));
  [...p.root.querySelectorAll(".talk ui-menu button")].find((b) => b.textContent === "Rename").click();
  const field = p.root.querySelector(".rename");
  assert.equal(p.root.activeElement, field);
  field.value = "Hall";
  field.dispatchEvent(new p.window.KeyboardEvent("keydown", { key: "Enter" }));
  assert.deepEqual(p.asked.find((a) => a.t === "rename"), { t: "rename", id: "venue", name: "Hall" });
  await until("the name is back", () => p.title() === "Venue", 3000);
  p.wire("venue").hear(answer("One")); // this drawing is due when it moves
  p.document.querySelector("main").append(p.box);
  await sleep(30);
  p.wire("venue").hear(answer("Two"));
  await until("what came after that", () => /Two/.test(p.log()), 3000);
});
test("with frames it is drawn in the next one, and not once more by the clock", async (t) => {
  const p = await page(t, { frames: true });
  await until("the chat is there", () => p.title() === "Main", 3000);
  p.wire("main").hear(answer("Soon"));
  await sleep(60);
  assert.match(p.log(), /Soon/); // the clock takes 200 ms
  let drawn = 0;
  const now = p.box.drawNow;
  p.box.drawNow = function () { drawn++; return now.call(this); };
  p.wire("main").hear(answer("Later"));
  await sleep(350);
  assert.equal(drawn, 1);
});

test("how much was used shows under the list, a limit shows when it's near, and with nothing left nobody can try again", async (t) => {
  const used = (answers, more = {}) => ({ turn: answers, spans: [["day", 9 * 3600_000], ["month", 20 * 24 * 3600_000]].map(([per, left]) => ({ per, starts: Date.now() - 3600_000, ends: Date.now() + left, answers, tokens: answers * 1000, cost: 0, ...(per === "day" && { most: { answers: 10 } }) })), ...more });
  const p = await page(t, { frames: true, use: used(3) }), $ = (s) => p.root.querySelector(s);
  await until("the chat is there", () => p.title() === "Main", 3000);
  assert.match($(".usage summary").textContent, /^3 of 10 answers since /);
  assert.match($(".usage dl").textContent, /3 of 10 answers, 3K tokens/);
  assert.equal($(".limit").hidden, true);
  p.wire("main").hear({ t: "message", message: { ...answer("It").message, state: "failed", error: "No." } });
  const again = () => [...p.root.querySelectorAll(".log footer button")].find((b) => b.textContent === "Try again");
  await until("it can be tried again", () => again() && !again().disabled);
  p.list().hear({ t: "use", use: used(8) });
  await until("it's near", () => !$(".limit").hidden);
  assert.match($(".limit").textContent, /^8 of 10 answers used\. It starts again at /);
  p.list().hear({ t: "use", use: used(10) });
  await until("it's reached", () => /^The limit of 10 answers a day is reached\. It starts again at /.test($(".limit").textContent));
  await until("nobody can try again", () => again().disabled);
  p.list().hear({ t: "use", use: used(9) }); await sleep(50); // an older one that comes late
  assert.match($(".limit").textContent, /is reached/);
  const over = used(11); over.spans[0].ends = Date.now() + 300;
  p.list().hear({ t: "use", use: over });
  await until("the next day begins by itself", () => $(".limit").hidden && !again().disabled, 3000);
  assert.match($(".usage summary").textContent, /^0 of 10 answers/);
});
