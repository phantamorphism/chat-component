// What a model writes is drawn as elements, and nothing of it is ever HTML.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { palette } from "../scripts/palette.mjs";

const { window } = new JSDOM("<body></body>", { url: "https://host.example/page" });
Object.assign(globalThis, { document: window.document, location: window.location });
const { outputFiles: [{ text }] } = await build({ entryPoints: ["src/ui/markdown.ts"], bundle: true, format: "esm", write: false, plugins: [palette] });
const { show } = await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`);
const drawn = (md) => { const el = document.createElement("div"); show(el, md); return el; };

test("nothing in a message becomes HTML, runs, or loads", () => {
  for (const md of ["<img src=x onerror=alert(1)>", "<script>alert(1)</script>", "a <b onclick=x>b</b>", "[x](javascript:alert(1))", "[x](data:text/html,<script>)", "![x](https://evil.example/pixel?what=secret)", "`<img src=x>`", "```\n<img src=x>\n```", "| <img src=x> |\n|---|\n| <svg onload=x> |", "<https://ok.example>", "[a](JaVaScRiPt:alert(1))", "&#106;avascript:alert(1)", "[x](&#106;avascript:alert(1))"]) {
    const el = drawn(md);
    assert.equal(el.querySelectorAll("img, script, svg:not(.icon), iframe, b, [onclick], [onerror], [onload]").length, 0, md);
    for (const a of el.querySelectorAll("a")) { assert.match(a.href, /^(https?|mailto):/, md); assert.equal(a.rel, "noopener noreferrer"); }
  }
  assert.equal(drawn("<img src=x>").textContent.trim(), "<img src=x>");
});
test("it draws what models write", () => {
  const el = drawn("# Title\n\nSome **bold** and `code` &amp; more\n\n- [x] done\n- two\n  1. nested\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n\n```js\nlet x;\n```");
  assert.deepEqual([...el.children].map((c) => c.tagName + (c.className ? `.${c.className}` : "")), ["H3", "P", "UL", "DIV.table", "DIV.code"]);
  assert.equal(el.querySelector("p").textContent, "Some bold and code & more");
  assert.equal(el.querySelectorAll("li ol li").length, 1);
  assert.equal(el.querySelector("td:last-child").style.textAlign, "right");
});
test("while more is written, what is there stays the same element", () => {
  const el = document.createElement("div");
  show(el, "One\n\nTwo"); const [one, two] = el.children;
  show(el, "One\n\nTwo and more\n\nThree");
  assert.equal(el.children[0], one); assert.notEqual(el.children[1], two); assert.equal(el.children.length, 3);
});
