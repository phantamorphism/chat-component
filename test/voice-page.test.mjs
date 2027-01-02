// Speaking in the page, with stand-ins for the browser's ear and voice, and the real server behind it.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { JSDOM, VirtualConsole } from "jsdom";
import { demo, sleep, until } from "./lib.mjs";

let it, list;
before(async () => { it = await demo({ vars: { CHAT_AGENT: "scripted" } }); list = await it.connect(""); });
after(() => it.stop());

/** A window with the chat in it, and an ear that a test speaks into. `local`: what the browser says about hearing on this device. */
async function open(t, { local, warned = true, attributes = "" } = {}) {
  const id = crypto.randomUUID();
  list.say({ t: "new", id, name: "Voice" }); await until("it's there", () => list.chats.some((c) => c.id === id));
  const problems = [], { window } = new JSDOM("<body></body>", { url: `${it.base}/`, runScripts: "outside-only", virtualConsole: new VirtualConsole().on("jsdomError", (e) => problems.push(e.message)) }), { document } = window;
  window.requestAnimationFrame = (run) => window.setTimeout(run, 1); window.cancelAnimationFrame = (n) => window.clearTimeout(n);
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.matchMedia ??= () => ({ matches: false });
  window.CSSStyleSheet.prototype.replaceSync ??= () => {};
  window.crypto.randomUUID ??= () => crypto.randomUUID();
  window.fetch = (at, how) => fetch(new URL(at, it.base), how);
  window.HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  window.HTMLDialogElement.prototype.close ??= function (value) { if (value !== undefined) this.returnValue = value; this.open = false; this.dispatchEvent(new window.Event("close")); };
  const ears = [], spoken = [], installed = [];
  window.SpeechRecognition = class {
    constructor() { ears.push(this); this.did = []; }
    start() { this.did.push("start"); window.setTimeout(() => this.onstart?.()); }
    stop() { this.did.push("stop"); window.setTimeout(() => { this.last?.(); this.onend?.(); }, 20); }
    abort() { this.did.push("abort"); }
    hear(...all) { this.onresult({ results: all.map((transcript) => ({ isFinal: false, 0: { transcript } })) }); }
  };
  if (local) { window.SpeechRecognition.prototype.processLocally = false; window.SpeechRecognition.available = async ({ langs: [lang] }) => local[lang] ?? "unavailable"; window.SpeechRecognition.install = async ({ langs }) => { installed.push(...langs); return true; }; }
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  window.speechSynthesis = { getVoices: () => [{ name: "Here", lang: "en-US", localService: true, default: true }], speak: (u) => spoken.push(u), cancel: () => spoken.push("cancel"), addEventListener() {}, removeEventListener() {} };
  window.eval((await (await fetch(`${it.base}/chat/chat.js`)).text()).replace(/\bexport\s*\{[^}]*\};?\s*$/, ""));
  if (warned) window.localStorage.setItem("chat-box:/chat:warned", JSON.stringify(["Your browser turns what you say into words. It may send the sound to its maker for that, and this chat can't tell whether it does."]));
  document.body.innerHTML = `<chat-box src="/chat" form="floating" open chat="${id}" ${attributes}></chat-box>`;
  const box = document.querySelector("chat-box"), root = box.shadowRoot, $ = (s) => root.querySelector(s), field = $(".write textarea");
  t.after(() => { box.remove(); window.close(); assert.deepEqual(problems, []); });
  await until("the chat is there", () => $(".picker span")?.textContent === "Scripted demo" && box.client.me);
  const p = {
    window, box, root, $, field, ears, spoken, installed, id, mic: $(".mic"),
    press: (key, on = field) => on.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true })),
    type: (text, at = text.length) => { field.value = text; field.setSelectionRange(at, at); field.dispatchEvent(new window.Event("input")); },
    bar: () => ($(".voicebar").hidden ? null : [$(".voicebar strong").textContent, $(".voicebar p + p").textContent].filter(Boolean).join(" | ")),
    /** Presses the microphone, and gives back the ear once it listens. */
    speak: async () => { const n = ears.length; p.mic.click(); await until("it listens", () => ears.length > n && p.bar()?.startsWith("Listening")); return ears.at(-1); },
    mine: () => [...root.querySelectorAll(".log > .person .words p")].map((x) => x.textContent),
  };
  return p;
}

test("what one says comes where the cursor is, and Enter sends it with the last words", async (t) => {
  const p = await open(t);
  p.type("Ask about the hall", 10);
  const ear = await p.speak();
  assert.equal(p.bar(), "Listening | Your browser turns it into words, and may send the sound to its maker for that.");
  assert.deepEqual([ear.lang, ear.continuous, ear.interimResults, p.mic.getAttribute("aria-pressed")], ["en-US", true, true, "true"]);
  ear.hear("the price"); assert.equal(p.field.value, "Ask about the price the hall");
  ear.hear("the price of", " and"); assert.equal(p.field.value, "Ask about the price of and the hall");
  ear.last = () => ear.hear("the size of");
  p.press("Enter");
  await until("it's sent", () => p.mine().includes("Ask about the size of the hall"));
  assert.equal(p.field.value, ""); assert.equal(p.bar(), null); assert.equal(p.mic.getAttribute("aria-pressed"), "false");
});

test("Escape ends the speaking and keeps the words, the cross takes them back, and typing ends it too", async (t) => {
  const p = await open(t);
  (await p.speak()).hear("one"); p.press("Escape");
  await until("it's over", () => p.bar() === null); assert.ok(p.box.open); assert.equal(p.field.value, "one");
  let ear = await p.speak(); ear.hear("two"); assert.equal(p.field.value, "one two");
  p.$(".voicebar button").click();
  await until("it's over", () => p.bar() === null); assert.equal(p.field.value, "one"); assert.ok(ear.did.includes("abort"));
  ear.hear("late"); assert.equal(p.field.value, "one");
  ear = await p.speak(); ear.hear("three"); p.type("one three!");
  await until("it's over", () => p.bar() === null); ear.hear("three four"); assert.equal(p.field.value, "one three!"); assert.ok(ear.did.includes("abort"));
});

test("when the browser takes a break it goes on, and in silence it stays off", async (t) => {
  const p = await open(t), first = await p.speak();
  first.hear("one thing"); first.onend();
  await until("it goes on", () => p.ears.length === 2);
  const second = p.ears[1]; second.hear("and another"); assert.equal(p.field.value, "one thing and another");
  second.onend(); await until("once more", () => p.ears.length === 3);
  p.ears[2].onerror({ error: "no-speech" }); p.ears[2].onend();
  await until("it's over", () => p.bar() === null); await sleep(30);
  assert.equal(p.ears.length, 3); assert.equal(p.field.value, "one thing and another");
  (await p.speak()).onend(); await until("it says so", () => p.bar() === "Nothing was heard.");
  p.press("Enter"); await until("it's sent", () => p.mine().length === 1);
});

test("it says why it doesn't work, and what was written stays", async (t) => {
  const p = await open(t);
  p.type("half");
  const ear = await p.speak(); ear.onerror({ error: "service-not-allowed" }); ear.onend();
  await until("it says why", () => p.bar()?.startsWith("Speaking isn't possible here."));
  assert.equal(p.field.value, "half"); assert.equal(p.$(".voicebar button").title, "Close");
  p.$(".voicebar button").click(); await until("it's gone", () => p.bar() === null); assert.equal(p.field.value, "half");
});

test("before sound leaves the device for the first time it asks, and only then", async (t) => {
  const p = await open(t, { warned: false });
  p.mic.click(); (await until("it asks", () => p.$("dialog button"))).click();
  await until("nothing happens", () => p.bar() === null && !p.$("dialog")); assert.equal(p.ears.length, 0);
  p.mic.click(); await until("it asks again", () => p.$("dialog")); p.$("dialog").close("yes");
  await until("it listens", () => p.ears.length === 1 && p.bar()?.startsWith("Listening"));
  p.press("Escape"); await until("it's over", () => !p.mic.disabled && p.mic.getAttribute("aria-pressed") === "false");
  await p.speak(); assert.equal(p.$("dialog"), null);
});

test("where the browser can hear on this device it does, without a question", async (t) => {
  const p = await open(t, { warned: false, local: { "en-US": "available" } }), ear = await p.speak();
  assert.equal(ear.processLocally, true); assert.equal(p.bar(), "Listening | What you say stays on this device.");
});

test("a language that has to be fetched first doesn't turn the microphone on later by itself", async (t) => {
  const p = await open(t, { warned: false, local: { "en-US": "downloadable" } });
  p.mic.click(); await until("it's ready", () => p.bar()?.startsWith("Your language is ready"));
  assert.deepEqual([p.installed, p.ears.length], [["en-US"], 0]);
});

test("nothing listens that one can't see: closing the chat, and going to another one", async (t) => {
  const p = await open(t);
  let ear = await p.speak(); ear.hear("one"); p.box.open = false;
  assert.ok(ear.did.includes("abort"));
  p.box.open = true; await until("it's open", () => p.bar() === null); assert.equal(p.field.value, "one");
  ear = await p.speak(); ear.hear("two"); p.box.chat = "main";
  assert.ok(ear.did.includes("abort")); assert.equal(p.field.value, "");
  p.box.chat = p.id; assert.equal(p.field.value, "one two");
  ear = await p.speak(); p.box.remove(); assert.ok(ear.did.includes("abort"));
});

test("an answer can be read aloud, one at a time, and speaking stops it", async (t) => {
  const p = await open(t), listen = () => [...p.root.querySelectorAll(".aloud")];
  p.type("hello"); p.press("Enter");
  await until("it's answered", () => listen().length === 1);
  listen()[0].focus(); listen()[0].click();
  assert.match(p.spoken.map((u) => u.text).join(" "), /^There is no model behind this\./); assert.doesNotMatch(p.spoken.map((u) => u.text).join(" "), /box\.context/);
  assert.equal(listen()[0].textContent, "Stop"); assert.equal(p.root.activeElement, listen()[0]);
  p.spoken.at(-1).onend(); assert.equal(listen()[0].textContent, "Listen"); assert.ok(!p.spoken.includes("cancel"));
  listen()[0].click(); await p.speak();
  assert.equal(p.spoken.at(-1), "cancel"); assert.equal(listen()[0].textContent, "Listen");
});

test("a host can leave both out", async (t) => {
  const p = await open(t, { attributes: 'voice="off"' });
  p.type("hello"); p.press("Enter");
  await until("it's answered", () => p.$(".log > .agent.done footer")); assert.ok(p.mic.hidden); assert.equal(p.$(".aloud"), null);
});
