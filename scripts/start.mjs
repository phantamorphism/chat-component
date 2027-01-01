// npm start: the demo on this machine only, with the helper for Claude Code and Codex. Everything is kept in .wrangler/state.
// Ctrl+C ends all of it. So does closing the terminal or killing this process: the server and every program are on a leash.
// Extra arguments go to wrangler, such as --port 9000.
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import "./build.mjs";
import { leashed, startHelper } from "../helper/helper.mjs";

const args = process.argv.slice(2), port = args.includes("--port") ? args[args.indexOf("--port") + 1] : "8801", base = `http://localhost:${port}`;
if (await fetch(base, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false)) { console.error(`Something runs on ${base} already. Stop it first, or use npm start -- --port <another>.`); process.exit(1); }
const secret = randomBytes(32).toString("hex"), helper = await startHelper({ secret });
const env = { ...process.env, CLOUDFLARE_CF_FETCH_ENABLED: "false", WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true", X_LOCAL_EXPLORER: "false", X_LOCAL_OBSERVABILITY: "false" };
const server = leashed(process.execPath, [fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url)), "dev", "--show-interactive-dev-session=false", "--log-level", "warn",
  "--var", `CHAT_HELPER:${helper.address}`, "--var", `CHAT_HELPER_SECRET:${secret}`, ...args], { env, cwd: fileURLToPath(new URL("..", import.meta.url)) });
server.on("exit", (code) => helper.stop().then(() => process.exit(code ?? 0)));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => server.stdin.end());

for (let i = 0; i < 120; i++) {
  await new Promise((r) => setTimeout(r, 500));
  if (!(await fetch(base).then((r) => r.ok, () => false))) continue;
  console.log(`
  The demo:  ${base}
  ${helper.found.length ? `Found here: ${helper.found.join(", ")}.` : "Neither Claude Code nor Codex is here. Install one and sign in, and it can answer here."} API keys go in .dev.vars, see README.md.
  Ctrl+C stops everything.
`);
  break;
}
