// A window with the chat in it, for tests of what somebody does in the page. jsdom lays nothing out, so a test that needs to know where something is says so itself.
import assert from "node:assert/strict";
import { JSDOM, VirtualConsole } from "jsdom";

/** `body`: what else is in the page. Its last lines run before the chat is there. */
export async function windowOf(t, base, { body = "", frames = true } = {}) {
  const problems = [], { window } = new JSDOM(`<body>${body}</body>`, { url: `${base}/`, runScripts: "outside-only", virtualConsole: new VirtualConsole().on("jsdomError", (e) => problems.push(e.message)) }), { document } = window;
  window.requestAnimationFrame = frames ? (run) => window.setTimeout(run, 1) : () => 1;
  window.cancelAnimationFrame = frames ? (n) => window.clearTimeout(n) : () => {};
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.matchMedia ??= () => ({ matches: false });
  window.CSSStyleSheet.prototype.replaceSync ??= () => {};
  window.crypto.randomUUID ??= () => crypto.randomUUID();
  window.fetch = (at, how) => fetch(new URL(at, base), how);
  window.eval((await (await fetch(`${base}/chat/chat.js`)).text()).replace(/\bexport\s*\{[^}]*\};?\s*$/, "")); // jsdom knows no modules
  t.after(() => { document.querySelector("chat-box")?.remove(); window.close(); assert.deepEqual(problems, []); });
  return window;
}
