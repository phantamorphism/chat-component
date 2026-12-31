// Starts a program that ends when this process does, also when this process is killed and can't clean up any more.
// Between the two stands a small Node process. It holds the other end of a pipe from here, and the system closes that pipe
// however this process ends. Then it ends the program, with everything the program has started, because all of that is one group.
import { spawn } from "node:child_process";

/** How long a program has to end by itself. */
const GRACE_MS = 3000;

// Runs in the process in between. Its stdin is the pipe, and what the program reads comes on 3.
const LEASH = `
const { spawn } = require("node:child_process");
const [input, command, ...args] = process.argv.slice(1);
const windows = process.platform === "win32";
const child = spawn(command, args, { stdio: [input === "input" ? 3 : "ignore", "inherit", "inherit"], detached: !windows });
const kill = (signal) => { try { if (windows) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"]); else process.kill(-child.pid, signal); } catch {} };
let ending = false, code = 1;
const end = () => { if (ending) return; ending = true; kill("SIGTERM"); setTimeout(() => { kill("SIGKILL"); process.exit(code); }, ${GRACE_MS}); };
child.on("error", (e) => { console.error(e.message); process.exit(127); });
child.on("exit", (c, signal) => {
  code = c ?? (signal ? 1 : 0);
  // What it has started and left behind goes too.
  kill("SIGTERM");
  setTimeout(() => { kill("SIGKILL"); process.exit(code); }, 50);
});
process.stdin.on("end", end).on("close", end).on("error", end).resume();
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, end);
`;

/** input: what the program reads on its stdin, if anything. true: child.stdio[3] stays open to write to. */
export function leashed(command, args, { stdio = "inherit", input, ...options } = {}) {
  const child = spawn(process.execPath, ["-e", LEASH, "--", input === undefined ? "none" : "input", command, ...args], { ...options, stdio: ["pipe", stdio, stdio, ...(input === undefined ? [] : ["pipe"])] });
  child.stdin.on("error", () => {});
  if (input !== undefined) child.stdio[3].on("error", () => {});
  if (input !== undefined && input !== true) child.stdio[3].end(input);
  return child;
}
