// Editing as somebody does it in the page, with the demo's scripted agent and the real server behind it. jsdom lays nothing out, so this is about what is there, the keyboard, and what is sent.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { JSDOM, VirtualConsole } from "jsdom";
import { demo, sleep, until } from "./lib.mjs";

let it, list;
before(async () => { it = await demo({ vars: { CHAT_AGENT: "scripted" } }); list = await it.connect(""); });
after(() => it.stop());

/** A window with the chat in it, on a chat of its own. */
async function open(t, id, { frames = true } = {}) {
  const problems = [], { window } = new JSDOM("<body></body>", { url: `${it.base}/`, runScripts: "outside-only", virtualConsole: new VirtualConsole().on("jsdomError", (e) => problems.push(e.message)) }), { document } = window;
  window.requestAnimationFrame = frames ? (run) => window.setTimeout(run, 1) : () => 1;
  window.cancelAnimationFrame = frames ? (n) => window.clearTimeout(n) : () => {};
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.matchMedia ??= () => ({ matches: false });
  window.CSSStyleSheet.prototype.replaceSync ??= () => {};
  window.crypto.randomUUID ??= () => crypto.randomUUID();
  window.fetch = (at, how) => fetch(new URL(at, it.base), how);
  window.eval((await (await fetch(`${it.base}/chat/chat.js`)).text()).replace(/\bexport\s*\{[^}]*\};?\s*$/, "")); // jsdom knows no modules
  document.body.innerHTML = `<chat-box src="/chat" form="floating" open chat="${id}"></chat-box>`;
  const box = document.querySelector("chat-box"), root = box.shadowRoot, $ = (s, of = root) => of.querySelector(s), all = (s) => [...root.querySelectorAll(s)];
  t.after(() => { box.remove(); window.close(); assert.deepEqual(problems, []); });
  const field = $(".write textarea");
  const page = {
    window, box, root, $, all, field,
    /** What one sees of each message: the words, and which version it is. */
    log: () => all(".log > article").map((a) => [...a.querySelectorAll(".words p")].map((p) => p.textContent).join(" ").slice(0, 24) + (a.querySelector(".versions > span") ? ` (${a.querySelector(".versions > span").textContent})` : "")),
    mine: (words) => all(".log > .person").find((a) => a.textContent.includes(words)),
    press: (key, on = root.activeElement, more = {}) => { const e = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true, ...more }); on.dispatchEvent(e); return e; },
    type: (text) => { field.value = text; field.dispatchEvent(new window.Event("input")); },
    editButton: (words) => [...page.mine(words).querySelectorAll("footer button")].find((b) => b.textContent === "Edit"),
    note: () => ($(".editbar").hidden ? null : $(".editbar p + p").textContent),
    /** The page is at rest: nobody answers. */
    rest: () => until("it's answered", () => { const last = all(".log > article").at(-1); return last?.classList.contains("agent") && last.classList.contains("done") && $(".ui-working", $(".log"))?.hidden; }),
    say: async (text) => { page.type(text); page.press("Enter", field); await until("it's there", () => page.mine(text)); await page.rest(); },
  };
  await until("the chat is there", () => $(".picker span")?.textContent === "Scripted demo" && box.client.me);
  return page;
}
const make = async () => { const id = crypto.randomUUID(); list.say({ t: "new", id, name: "Page" }); await until("it's there", () => list.chats.some((c) => c.id === id)); return id; };

test("with the keyboard: up takes the last message, Enter sends the new version, and the arrows go between them", async (t) => {
  const p = await open(t, await make());
  await p.say("hello");
  await p.say("good morning");
  p.type("half a thought"); p.type("");
  assert.ok(p.press("ArrowUp", p.field).defaultPrevented);
  assert.equal(p.field.value, "good morning");
  assert.equal(p.root.activeElement, p.field);
  assert.ok(p.mine("good morning").classList.contains("editing"));
  assert.equal(p.note(), "The old version is kept, with what came after it.");
  assert.equal(p.root.getElementById(p.field.getAttribute("aria-describedby")), p.$(".editbar"));
  p.type("good evening"); p.press("Enter", p.field);
  await until("the new version", () => p.log().some((l) => l === "good evening (2 / 2)")); await p.rest();
  assert.equal(p.log().length, 4);
  assert.equal(p.field.value, ""); assert.equal(p.note(), null);
  const [left, right] = p.all(".versions button");
  assert.deepEqual([left.getAttribute("aria-label"), right.disabled, left.disabled], ["The version before", true, false]);
  left.focus(); left.click();
  await until("the old one", () => p.log().includes("good morning (1 / 2)"));
  // The keyboard stays with the arrows. There is nothing before this one, so it's on the way back.
  await until("the keyboard is there", () => p.root.activeElement?.getAttribute("aria-label") === "The next version");
  p.root.activeElement.click();
  await until("back again", () => p.log().includes("good evening (2 / 2)"));
});

test("Escape ends the editing and brings back what was being written, and only the next one closes the chat", async (t) => {
  const p = await open(t, await make());
  await p.say("hello");
  p.type("half a thought");
  p.press("ArrowUp", p.field); // there is something in the field, so this is only an arrow
  assert.equal(p.field.value, "half a thought");
  p.editButton("hello").click();
  assert.equal(p.field.value, "hello");
  p.type("hello there");
  p.press("Escape", p.field);
  assert.equal(p.field.value, "half a thought"); assert.ok(p.box.open);
  await until("nothing says that it's edited", () => p.note() === null && !p.root.querySelector(".editing"));
  p.editButton("hello").click(); p.type("hey"); p.press("Enter", p.field);
  await until("the new version", () => p.log()[0] === "hey (2 / 2)");
  assert.equal(p.field.value, "half a thought");
  p.press("Escape", p.field);
  assert.ok(!p.box.open);
});

test("Escape does that wherever the keyboard is in the chat, also in a sidebar", async (t) => {
  const p = await open(t, await make());
  await p.say("hello");
  for (const form of ["floating", "sidebar"]) {
    p.box.form = form;
    for (const at of [() => p.editButton("hello"), () => p.$(".log"), () => p.$(".head .title")]) {
      p.editButton("hello").click(); await until("it's edited", () => p.note());
      at().focus(); assert.equal(p.root.activeElement, at());
      p.press("Escape");
      await until("it isn't any more", () => p.note() === null);
      assert.equal(p.field.value, ""); assert.equal(p.root.activeElement, p.field); assert.ok(p.box.open);
    }
  }
});

test("Edit only shows when one is at the message, however often that is drawn, and with versions it stays", async (t) => {
  const p = await open(t, await make());
  await p.say("hello"); await p.say("again");
  const quiet = () => p.all(".log > .person").map((a) => a.classList.contains("quiet"));
  assert.deepEqual(quiet(), [true, true]);
  p.editButton("again").click(); await until("it's edited", () => p.note()); p.press("Escape"); await until("it isn't any more", () => p.note() === null);
  assert.deepEqual(quiet(), [true, true]);
  p.editButton("again").click(); p.type("once more"); p.press("Enter", p.field); await until("the new version", () => p.log().includes("once more (2 / 2)")); await p.rest();
  assert.deepEqual(quiet(), [true, false]);
});

test("before one sends it, it says what stays done, and afterwards the message says so", async (t) => {
  const p = await open(t, await make());
  p.type('put "Book the band" in the note'); p.press("Enter", p.field);
  (await until("it asks", () => p.all(".question button").find((b) => b.textContent === "At the end"))).click();
  await p.rest();
  p.editButton("Book the band").click();
  assert.equal(p.note(), "The old version is kept, with what came after it. Not undone: Writing the note.");
  p.type("never mind"); p.press("Enter", p.field);
  await until("the new version", () => p.log()[0] === "never mind (2 / 2)");
  assert.equal(p.$(".about", p.mine("never mind")).textContent, "Done in another version, and not undone: Writing the note");
});

test("while it answers: the edit says that this stops, and the arrows wait", async (t) => {
  const p = await open(t, await make());
  await p.say("hello"); p.editButton("hello").click(); p.type("hey"); p.press("Enter", p.field);
  await until("it writes", () => p.all(".agent.working .words").length);
  assert.ok(p.all(".versions button").every((b) => b.disabled));
  p.type("and this"); p.press("Enter", p.field);
  await until("it waits", () => p.mine("and this")?.textContent.includes("Goes along with the next answer"));
  p.editButton("and this").click();
  assert.equal(p.note(), "Nobody has read it yet, so it's only changed.");
  p.press("Escape", p.field);
  p.editButton("hey").click();
  assert.equal(p.note(), "The answer that is going on stops. The old version is kept, with what came after it.");
  p.type("hi"); p.press("Enter", p.field);
  await until("the third version", () => p.log()[0] === "hi (3 / 3)"); await p.rest();
  assert.deepEqual(p.log().slice(0, 2), ["hi (3 / 3)", "and this"]);
  assert.ok(!p.all(".versions button")[0].disabled);
});

test("two windows: both show the same version, and an edit of one that went away is one more version", async (t) => {
  const id = await make(), a = await open(t, id), b = await open(t, id, { frames: false });
  await a.say("hello"); await until("the other has it", () => b.editButton("hello")); await b.rest();
  b.editButton("hello").click(); b.type("from the other window");
  a.editButton("hello").click(); a.type("from this one"); a.press("Enter", a.field);
  await until("the other shows it", () => b.log()[0] === "from this one (2 / 2)");
  assert.equal(b.field.value, "from the other window");
  await until("and says what that means", () => b.note() === "It isn't on show any more. What you send is one more version of it.");
  b.press("Enter", b.field);
  await until("both show that", () => [a, b].every((p) => p.log()[0] === "from the other window (3 / 3)"));
});

test("files stay with the message, and the page's context goes along as it is now if it's still the same", async (t) => {
  const id = await make(), p = await open(t, id), server = await it.connect(`/${id}`);
  p.box.context = () => ({ label: "Note", text: "as it was" });
  p.box.refresh();
  const file = await (await fetch(`${it.base}/chat/files/${id}?name=a.txt`, { method: "POST", headers: { "content-type": "text/plain", origin: it.base }, body: "alpha" })).json();
  p.box.client.chat(id).send("read this", [file], p.box.context()); await until("it's there", () => p.mine("read this")); await p.rest();
  p.box.context = () => ({ label: "Note", text: "as it is now" });
  p.editButton("read this").click();
  await until("both are there", () => p.all(".chip > span").map((c) => c.textContent).join() === "Note,a.txt");
  p.type("read it again"); p.press("Enter", p.field); await until("it's sent", () => p.log()[0] === "read it again (2 / 2)");
  assert.deepEqual(server.messages[0].parts.map((x) => x.text ?? x.name), ["as it is now", "a.txt", "read it again"]);
  await p.rest();
  // Something else is open by now, so what it was about stays. Both can be left out.
  p.box.context = () => ({ label: "Another", text: "other" });
  p.editButton("read it again").click();
  await until("still the note", () => p.all(".chip > span")[0]?.textContent === "Note");
  p.all(".chip button")[1].click();
  p.type("and again"); p.press("Enter", p.field); await until("it's sent", () => p.log()[0] === "and again (3 / 3)");
  assert.deepEqual(server.messages[0].parts.map((x) => x.text ?? x.name), ["as it is now", "and again"]);
});

test("what a search finds in another version opens in that version", async (t) => {
  const p = await open(t, await make());
  await p.say("the quokka"); await p.say("something else");
  p.editButton("the quokka").click(); p.type("the wombat"); p.press("Enter", p.field); await until("the new version", () => p.log()[0] === "the wombat (2 / 2)"); await p.rest();
  const seek = p.$(".list input"); seek.value = "the quokka"; seek.dispatchEvent(new p.window.Event("input"));
  const hit = await until("it's found", () => p.all(".hit").find((e) => e.querySelector("mark") && /^thequokka/.test(e.querySelector(".said").textContent.replace(/\s/g, ""))));
  assert.match(hit.textContent, /Another version, now/);
  hit.click();
  await until("it's on show", () => p.log()[0] === "the quokka (1 / 2)" && p.log().length === 4);
  await sleep(50);
  assert.ok(p.mine("the quokka").classList.contains("found"));
});
