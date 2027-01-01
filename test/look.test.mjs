// The look is Palette's, and it reaches the chat in its shadow root with and without Palette in the page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fonts, tokens } from "../scripts/palette.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), css = read("src/ui/chat.css"), palette = read("node_modules/@phantamorphism/palette/dist/palette.css"), made = tokens();

test("every token of Palette is there in the chat, as the page has it or else as Palette does", () => {
  const all = new Set([...palette.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?<![\w-])(--ui-[\w-]+)\s*:/g)].map((m) => m[1]));
  assert.ok(all.size > 50);
  for (const name of all) assert.ok(made.includes(`--page${name.slice(1)}:var(${name})`) && made.includes(`${name}:var(--page${name.slice(1)},`) || name === "--ui-font-head", name);
  assert.match(made, /\.ui\{--ui-page:var\(--page-ui-page,light-dark\(#\w+, #\w+\)\);/);
  assert.match(made, /@media \(pointer: coarse\)\{\.ui\{--ui-size-control:var\(--ui-size-touch\)/); // a finger needs the room, whatever the page says
  assert.doesNotMatch(made, /:root/);
});
test("the chat has no color or font of its own, and uses no token that isn't there", () => {
  const own = css.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.deepEqual(own.match(/#[\da-f]{3,8}\b|rgba?\(|hsla?\(|light-dark\(|font-family/gi), null);
  for (const [, name] of own.matchAll(/var\((--ui-[\w-]+)/g)) assert.ok(made.includes(`${name}:`), name);
});
test("the letters come in one file, without one that isn't used", () => {
  assert.deepEqual([...fonts().matchAll(/font-family: "([^"]+)"; src: url\(data:font\/woff2;base64,\w/g)].map((m) => m[1]), ["Geist", "Geist Mono"]);
});
