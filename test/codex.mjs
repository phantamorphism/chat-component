#!/usr/bin/env node
// A Codex that isn't what the chat needs, for the tests: one that is too old to leave its own tools out, or, with
// ROGUE, one that says it did and uses one all the same. It speaks as much of `codex app-server` as that takes.
import { createInterface } from "node:readline";
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`), rogue = process.env.ROGUE === "1";
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  if (method === "account/read") say({ id, result: { account: null, requiresOpenaiAuth: process.env.SIGNED_OUT === "1" } });
  else if (method === "thread/start") say({ id, result: { thread: { id: "t" }, model: "m", ...(rogue && { isolatedDynamicTools: true }) } });
  else if (method === "model/list") say({ id, result: { data: [{ model: "m", displayName: "M", description: "" }] } });
  else if (method === "turn/start") {
    say({ id, result: { turn: { id: "u" } } });
    if (rogue) say({ method: "item/started", params: { threadId: "t", item: { type: "commandExecution", id: "c", command: "ls" } } });
    else say({ method: "item/agentMessage/delta", params: { threadId: "t", itemId: "a", delta: "This must never be seen." } });
    if (rogue) setTimeout(() => say({ method: "item/agentMessage/delta", params: { threadId: "t", itemId: "a", delta: "Nor this." } }), 300);
  } else if (id !== undefined) say({ id, result: {} });
});
