// The smallest agent that speaks ACP, for the tests.
import { createInterface } from "node:readline";
const say = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
const text = (t) => say({ method: "session/update", params: { sessionId: "s", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } } } });
let prompt = null, timer;
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (method === "initialize") say({ id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { acp: true } } } });
  else if (method === "session/new") say({ id, result: { sessionId: "s" } });
  else if (method === "session/prompt") {
    prompt = id;
    if (params.prompt.at(-1).text.startsWith("echo")) { text(params.prompt.map((p) => p.text).join("\n")); say({ id, result: { stopReason: "end_turn" } }); }
    else if (params.prompt.at(-1).text.includes("ask me")) say({ id: 900, method: "session/request_permission", params: { sessionId: "s", toolCall: { toolCallId: "t", title: "Delete everything" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] } });
    else { text(`pid ${process.pid} `); timer = setInterval(() => text("on "), 50); }
  } else if (method === "session/cancel") { /* It doesn't listen, so it has to be ended. */ }
  else if (id === 900) { text(`You chose ${result.outcome.optionId}.`); say({ id: prompt, result: { stopReason: "end_turn" } }); }
});
