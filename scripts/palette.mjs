// What esbuild needs to put Palette into the chat. package.json says which commit of it, and nothing else does.
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../node_modules/@phantamorphism/palette/${path}`, import.meta.url), "utf8");

/**
 * Palette's tokens for a shadow root. They are written for the top of a page, and `:root` means nothing in there. So each
 * is set again on what has the class `ui`: with what the page around says, if that has Palette or sets the token itself,
 * and else with Palette's own. The value of the page goes by another name on its way in, or the token would mean itself.
 */
export function tokens(css = read("dist/palette.css")) {
  const names = new Set(), rules = [];
  const take = (selector, body, media) => {
    if (!/^:root\b/.test(selector.trim())) return;
    const fixed = selector.includes(":root:root"); // those that a page has no say in, such as the height of a button under a finger
    const set = body.split(";").map((d) => d.trim()).filter((d) => d.startsWith("--")).map((d) => {
      const at = d.indexOf(":"), name = d.slice(0, at), value = d.slice(at + 1).trim();
      names.add(name);
      return `${name}:${fixed ? value : `var(--page${name.slice(1)},${value})`}`;
    });
    if (set.length) rules.push(media ? `${media}{.ui{${set.join(";")}}}` : `.ui{${set.join(";")}}`);
  };
  for (const [, media, inside, selector, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(@media[^{]+)\{((?:[^{}]|\{[^{}]*\})*)\}|([^{}@;]+)\{([^{}]*)\}/g)) {
    if (!media) take(selector, body); else for (const [, s, b] of inside.matchAll(/([^{}]+)\{([^{}]*)\}/g)) take(s, b, media.trim());
  }
  if (!names.size) throw new Error("There are no tokens in Palette's stylesheet.");
  return `:host{${[...names].map((n) => `--page${n.slice(1)}:var(${n})`).join(";")}}\n${rules.join("\n")}\n`;
}

/** Palette's letters as one stylesheet with the files in it, without those for the head of a document, which a chat doesn't have. */
export function fonts() {
  return read("dist/fonts.css").replace(/^@font-face \{ font-family: "Geist Serif".*\n/m, "").replace(/url\((fonts\/[\w.]+)\)/g, (_, file) => `url(data:font/woff2;base64,${readFileSync(new URL(`../node_modules/@phantamorphism/palette/dist/${file}`, import.meta.url), "base64")})`);
}

/** For `import tokens from "palette:tokens"`. */
export const palette = { name: "palette", setup(build) {
  build.onResolve({ filter: /^palette:tokens$/ }, ({ path }) => ({ path, namespace: "palette" }));
  build.onLoad({ filter: /.*/, namespace: "palette" }, () => ({ contents: tokens(), loader: "text" }));
} };
