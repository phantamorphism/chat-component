// Bundles the component for the browser, puts it into the server as text, and bundles the server's parts for other projects.
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fonts, palette } from "./palette.mjs";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const common = { bundle: true, format: "esm", target: "es2024", logLevel: "warning", legalComments: "none" };
/** What is in the file from elsewhere. Their licences are in dist/licenses. */
const notice = `/*! With ${readFileSync("node_modules/@phantamorphism/palette/dist/palette.js", "utf8").match(/^\/\*! (.+?) \*\//)[1]}. See dist/licenses for the colors, icons and letters in it. */`;
const { outputFiles: [{ text }] } = await build({ ...common, entryPoints: ["src/ui/index.ts"], minify: true, write: false, loader: { ".css": "text" }, plugins: [palette], banner: { js: notice } });
for (const folder of ["dist", "types"]) mkdirSync(folder, { recursive: true });
writeFileSync("dist/chat.js", text);
writeFileSync("src/ui.gen.ts", `// Made by scripts/build.mjs from src/ui.\nexport default ${JSON.stringify(text)};\n/** Palette's letters, with the files in it. */\nexport const fonts = ${JSON.stringify(fonts())};\n`);
cpSync("node_modules/@phantamorphism/palette/dist/licenses", "dist/licenses", { recursive: true });
cpSync("node_modules/@phantamorphism/palette/LICENSE", "dist/licenses/palette.txt");
await build({ ...common, entryPoints: { server: "src/server/index.ts", agents: "src/agents/index.ts" }, outdir: "dist", external: ["cloudflare:*", "node:*"], platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser"] });
