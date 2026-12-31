// For the tests of the main chat going on by itself: a stand-in for the model that does whatever the test wants.
import { demo, model, sleep, until } from "./lib.mjs";

export const textOf = (content) => (typeof content === "string" ? content : content.map((b) => b.text ?? "").join("\n"));
export const results = (m) => (Array.isArray(m.messages.at(-1).content) ? m.messages.at(-1).content.filter((b) => b.type === "tool_result") : []);
export const isMain = (m) => !!m.tools?.some((t) => t.name === "chat_start");
export const said = (m) => textOf(m.messages.at(-1).content);
/** How often it has called a tool in this answer. */
const calls = (m) => { let n = 0; for (const x of [...m.messages].reverse()) { if (x.role === "user" && !(Array.isArray(x.content) && x.content.some((b) => b.type === "tool_result"))) break; if (x.role === "user") n++; } return n; };
/** Main starts these when somebody writes "go", and answers everything else with `then`. */
export const starts = (names, then = () => ({ text: "Noted." })) => (m) => (/(^|\n)go$/.test(said(m)) || (results(m).length && calls(m) < names.length && !said(m)) ? { tool: "chat_start", input: { name: names[calls(m)], text: `Look into ${names[calls(m)]}` } } : results(m).length ? { text: "They are at it." } : then(m));

export async function acting() {
  const all = {
    /** What the main chat's model and that of the others say. */
    main: () => ({ text: "Fine." }), other: () => ({ text: "It is done." }),
    async open() { all.list = await all.it.connect(""); all.page = await all.it.connect("/main"); },
    alone: () => all.page.messages.filter((m) => m.alone),
    /** Somebody writes, and has an answer. A result can be there right after it. */
    async go() { const id = all.page.send("go"); await until("an answer", () => all.page.messages[all.page.messages.findIndex((m) => m.id === id) + 1]?.state === "done"); },
    /** Whether nothing happens for longer than it waits before it acts. */
    async quiet() { const count = all.page.messages.length; await sleep(4000); return all.page.messages.length === count && all.page.messages.every((m) => m.state !== "working"); },
    /** What the main chat's model was asked last. */
    asked: () => all.ai.asked.filter(isMain).at(-1),
    async stop() { await all.it.stop(); all.ai.stop(); },
  };
  all.ai = await model((m) => (isMain(m) ? all.main(m) : all.other(m)));
  all.it = await demo({ vars: { CHAT_AGENT: "anthropic", ANTHROPIC_API_KEY: "sk-ant-api03-test", ANTHROPIC_BASE_URL: all.ai.address } });
  await all.open();
  return all;
}
