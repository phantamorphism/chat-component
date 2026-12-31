// Bundles the component for the browser, puts it into the server as text, and bundles the server's parts for other projects.
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const common = { bundle: true, format: "esm", target: "es2024", logLevel: "warning", legalComments: "none" };
const { outputFiles: [{ text }] } = await build({ ...common, entryPoints: ["src/ui/index.ts"], minify: true, write: false, loader: { ".css": "text" } });
for (const folder of ["dist", "types"]) mkdirSync(folder, { recursive: true });
writeFileSync("dist/chat.js", text);
writeFileSync("src/ui.gen.ts", `// Made by scripts/build.mjs from src/ui.\nexport default ${JSON.stringify(text)};\n`);
await build({ ...common, entryPoints: { server: "src/server/index.ts", agents: "src/agents/index.ts" }, outdir: "dist", external: ["cloudflare:*", "node:*"], platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser"] });
