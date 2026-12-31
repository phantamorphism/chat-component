// Runs agents that speak the Agent Client Protocol for a server that can't start programs itself, such as a Worker. For
// Node, on the machine where they are installed and signed in. It passes lines between the two and reads none of them.
//
// Who can use it: at an address on this machine, only a server with the same secret, and never a web page. On a Unix
// socket it can do without: that is a file which only the same user can open. A program runs for one answer. It ends when
// the server stops listening, and everything ends when this does, however that happens.
//
//   import { startHelper } from "./helper/helper.mjs";
//   const helper = await startHelper({ secret });     // helper.address is for CHAT_HELPER, secret for CHAT_HELPER_SECRET
//
// Or as a program: CHAT_HELPER_SECRET=… node helper/helper.mjs [--port 8802 | --socket /path]. It says "ready", then where
// it is and what it found, and ends when its stdin does. That is how Cell wants its services, see app.json.
import { randomUUID, timingSafeEqual } from "node:crypto";
import { accessSync, chmodSync, constants, mkdirSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir, userInfo } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { leashed } from "./leash.mjs";

export { leashed };

const MAX = { body: 40_000_000, runs: 6 };
/** A program that says nothing for this long is stuck. */
const SILENCE_MS = 15 * 60_000;
/** One that has asked for something isn't stuck: it waits, such as for a person's answer. But not all day. */
const WAIT_MS = 4 * 3600_000;
const require = createRequire(import.meta.url);
/** Where an adapter's own code is, when it's installed. See helper/package.json. */
const adapter = (name) => { try { return join(dirname(require.resolve(`${name}/package.json`)), "dist/index.js"); } catch { return null; } };

/** What it can run: what has to be installed, and how that is started. */
export const AGENTS = {
  "claude-code": {
    command: "claude", name: "Claude Code",
    start(program) {
      const script = adapter("@agentclientprotocol/claude-agent-acp");
      return script && { command: process.execPath, args: [script], env: { CLAUDE_CODE_EXECUTABLE: program, CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false", DISABLE_AUTOUPDATER: "1", ENABLE_TOOL_SEARCH: "false" } };
    },
  },
  codex: {
    command: "codex", name: "Codex",
    start(program) {
      const script = adapter("@agentclientprotocol/codex-acp");
      return script && { command: process.execPath, args: [script], env: { CODEX_PATH: program, NO_BROWSER: "1" } };
    },
  },
};

/** Where programs often are when whoever started this has a short PATH, such as an app on a Mac. */
const PLACES = [join(homedir(), ".local/bin"), join(homedir(), ".claude/local"), "/opt/homebrew/bin", "/usr/local/bin"];
const path = () => [...new Set([...(process.env.PATH ?? "").split(delimiter), ...PLACES].filter(Boolean))];
function programOf(command) {
  for (const file of command.includes("/") ? [command] : path().map((folder) => join(folder, command))) {
    try { accessSync(file, constants.X_OK); if (statSync(file).isFile()) return file; } catch { /* not here */ }
  }
  return null;
}
/** How to start an agent here, or null. */
function ready(agent) {
  const program = agent && programOf(agent.command);
  return program ? (agent.start ? agent.start(program) : { command: program, args: agent.args ?? [], env: agent.env ?? {} }) : null;
}

/** What a program needs of this process's environment. When this runs inside Claude Code, what that one says to its own children isn't for this one. */
function environment(own) {
  const env = { ...process.env, PATH: path().join(delimiter), ...own };
  for (const name of Object.keys(env)) if (name === "CLAUDECODE" || name === "CHAT_HELPER_SECRET" || (/^CLAUDE_CODE_/.test(name) && !(name in own) && !/^CLAUDE_CODE_(OAUTH_|USE_|SKIP_|API_|CLIENT_|CERT_)/.test(name))) delete env[name];
  for (const name of ["NO_PROXY", "no_proxy"]) env[name] = [env[name], "127.0.0.1"].filter(Boolean).join(",");
  return env;
}

/** agents: more of them, or others, by name: { command, name, args, env }. home: an empty folder that they start in. */
export async function startHelper({ secret, port = 0, socket, agents = {}, home = join(tmpdir(), `chat-component-${userInfo().uid}`) }) {
  if (!socket && !(typeof secret === "string" && secret.length >= 32)) throw new Error("The helper needs a secret of 32 characters or more, because anything on this machine can reach its address.");
  const all = { ...AGENTS, ...agents }, runs = new Map();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (process.getuid && statSync(home).uid !== process.getuid()) throw new Error(`${home} belongs to somebody else.`);

  const server = createServer((request, response) => handle(response, async () => {
    // A web page can send a request to this machine. A browser says where it comes from.
    if (request.headers.origin || request.headers["sec-fetch-site"]) return say(response, 403, { text: "This isn't for browsers." });
    if (secret && !same(/^Bearer (\S+)$/i.exec(request.headers.authorization ?? "")?.[1] ?? "", secret)) return say(response, 401, { text: "The helper doesn't know this server. Both need the same CHAT_HELPER_SECRET." });
    const at = `${request.method} ${request.url}`;
    if (at === "GET /") return say(response, 200, { found: Object.keys(all).filter((name) => ready(all[name])) });
    if (at === "POST /run") return run(await read(request), response);
    if (at === "POST /say") {
      const { run, message } = await read(request), to = runs.get(run);
      if (!to || !message || typeof message !== "object") return say(response, 404, { text: "There is no such run." });
      to.heard(message);
      to.stdin.write(`${JSON.stringify(message)}\n`);
      return say(response, 200, {});
    }
    say(response, 404, { text: "There is no such address." });
  }));

  function run({ agent }, response) {
    const it = Object.hasOwn(all, agent) ? all[agent] : null, how = ready(it);
    if (!how) return say(response, 409, { text: `${it?.name ?? "This agent"} isn't installed on this machine.` });
    if (runs.size >= MAX.runs) return say(response, 429, { text: `${MAX.runs} answers are being worked on already. Try again when one is done.` });
    const id = randomUUID();
    let over = false, silence, errors = "";
    /** What it has asked for and has no answer to yet. */
    const asked = new Set();
    const child = leashed(how.command, how.args, { cwd: home, env: environment(how.env), stdio: "pipe", input: true });
    const write = (value) => { if (!over) response.write(`${JSON.stringify(value)}\n`); };
    /** Lets go of the leash, which ends the program and everything it started. */
    const finish = (error) => {
      if (over) return;
      if (error) write({ error });
      over = true;
      clearTimeout(silence);
      response.end();
      child.stdin.end();
    };
    const listen = () => { clearTimeout(silence); silence = asked.size ? setTimeout(() => finish(`${it.name} waited ${WAIT_MS / 3600_000} hours for an answer, so it was stopped.`), WAIT_MS) : setTimeout(() => finish(`${it.name} hasn't said anything for ${SILENCE_MS / 60_000} minutes, so it was stopped.`), SILENCE_MS); };
    runs.set(id, { stdin: child.stdio[3], finish, heard({ id, method }) { if (method === undefined && asked.delete(id)) listen(); }, ended: new Promise((resolve) => child.on("close", () => { runs.delete(id); resolve(); })) });
    response.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    write({ run: id, cwd: home });
    response.on("close", () => finish());
    listen();
    createInterface({ input: child.stdout }).on("line", (line) => {
      let said;
      try { said = JSON.parse(line); } catch { return listen(); }
      if (said?.method !== undefined && said.id !== undefined) asked.add(said.id);
      listen();
      if (said && typeof said === "object") write({ said });
    });
    child.stderr.setEncoding("utf8").on("data", (text) => { errors = (errors + text).slice(-2000); });
    child.on("error", (e) => finish(`${it.name}: ${e.message}`));
    child.on("close", () => finish(`${it.name}: ${errors.trim().split("\n").at(-1)?.slice(0, 300) || "It ended without an answer."}`));
  }

  await new Promise((resolve, reject) => server.once("error", reject).listen(...(socket ? [socket] : [port, "127.0.0.1"]), () => { server.off("error", reject); resolve(); }));
  if (socket) chmodSync(socket, 0o600);
  return {
    address: socket ? `unix:${socket}` : `http://127.0.0.1:${server.address().port}`,
    found: Object.keys(all).filter((name) => ready(all[name])),
    async stop() {
      const going = [...runs.values()];
      for (const run of going) run.finish("The helper was stopped.");
      server.close(); server.closeAllConnections();
      await Promise.all(going.map((run) => run.ended));
    },
  };
}

// ---- Small things ----

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const say = (response, status, value) => { response.writeHead(status, { "content-type": "application/json", "x-content-type-options": "nosniff" }).end(JSON.stringify(value)); };
class Refused extends Error {}
async function read(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) { if ((size += part.length) > MAX.body) throw new Refused("This is too much."); parts.push(part); }
  try { const m = JSON.parse(Buffer.concat(parts).toString("utf8")); if (m && typeof m === "object") return m; } catch { /* below */ }
  throw new Refused("This is not JSON.");
}
async function handle(response, answer) {
  try { await answer(); } catch (e) {
    if (response.headersSent) response.end(); else say(response, e instanceof Refused ? 400 : 500, { text: e instanceof Refused ? e.message : "The helper has a problem." });
    if (!(e instanceof Refused)) console.error(e);
  }
}

// ---- As a program ----

const real = (file) => { try { return realpathSync(file); } catch { return file; } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const value = (name) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
  const helper = await startHelper({ secret: process.env.CHAT_HELPER_SECRET, port: Number(value("--port") ?? 0), socket: value("--socket") }).catch((e) => { console.error(e.message); process.exit(1); });
  console.log("ready");
  console.log(JSON.stringify({ address: helper.address, found: helper.found }));
  const end = () => helper.stop().then(() => process.exit(0));
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, end);
  process.stdin.on("end", end).on("close", end).on("error", end).resume();
}
