// A stand-in for an agent, for trying the chat with no key and nothing installed. It understands a few sentences and has
// no model in it. It is also the shortest example of a plugin.
import type { Agent, AgentEvent, Turn } from "../src/agent";
import { fresh, written } from "../src/agents/common";

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => { const t = setTimeout(resolve, ms); signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }); });

export const scripted: Agent = { name: "scripted", needs: "", find: () => ({ label: "Scripted demo", respond }) };

async function* respond(turn: Turn): AsyncGenerator<AgentEvent | string> {
  const { signal } = turn, news = fresh(turn.messages).filter((m) => m.from.kind !== "chat" || !turn.chat.main), message = news.at(-1);
  const asked = message ? written({ ...message, parts: message.parts.filter((p) => p.type === "text") }).replace(/^\[Message from.*\]\n/, "") : "";
  const say = async function* (text: string) { for (const piece of text.match(/\s*\S+/g) ?? []) { if (signal.aborted) return; yield piece; await pause(22, signal); } };
  const pointed = message?.parts.flatMap((p) => (p.type === "context" && p.thing !== undefined ? [/^Line (\d+) of the note:\n(.*)$/s.exec(p.text)] : []))[0];
  await pause(400, signal);
  yield { type: "used", input: 0, output: 0 }; // there is no model

  const starts = [...asked.matchAll(/(?:^|\band\b|[.;\n])\s*start (?:a chat (?:called|named) )?["“]?([^"”:.;\n]{2,40}?)["”]?\s*:\s*([^.;\n]+)/gi)];
  const done = message ? [] : [...new Set(fresh(turn.messages).filter((m) => m.from.kind === "chat").map((m) => m.from.name))];
  if (done.length) {
    yield* say(`${done.length > 1 ? `${done.slice(0, -1).join(", ")} and ${done.at(-1)} are` : `${done[0]} is`} done. A model would say here what came of it, and go on with the next step.`);
  } else if (message?.from.kind === "chat") {
    yield* say(`A model would work on “${asked}” here. This is a script, so there is nothing to report.`);
  } else if (starts.length && turn.chat.main) {
    yield* say(starts.length === 1 ? "I'll give that a chat of its own." : `I'll give those ${starts.length} a chat each.`);
    for (const [, name, text] of starts) await turn.call("chat_start", { name, text });
    yield* say(" What comes of it arrives here.");
  } else if (/what.*chats|how.*(stand|going)/i.test(asked) && turn.chat.main) {
    const chats = JSON.parse((await turn.call("chat_list", {})).text) as { name: string; state: string; last: string }[];
    yield* say(chats.length ? `| Chat | State |\n|---|---|\n${chats.map((c) => `| ${c.name} | ${c.state} |`).join("\n")}\n` : "There are no others yet.");
  } else if (pointed) {
    const [, line, old] = pointed, mark = /^\s*[-*] /.exec(old!)?.[0] ?? "", words = old!.slice(mark.length), own = /["“](.+)["”]/.exec(asked)?.[1];
    const now = own ? mark + own : /\b(remove|delete|away)\b/i.test(asked) ? "" : /\b(capitals|louder)\b/i.test(asked) ? mark + words.toUpperCase() : /\bask\b/i.test(asked) ? null : undefined;
    const change = (text: string) => turn.call("note_change", { line: Number(line), old, new: text });
    if (now === undefined) yield* say("There is no model behind this, so it only knows a few things to do with a line. Write “capitals”, “remove it”, or the new words in quotes.");
    else if (now === null) { const what = await turn.ask("What should it be?", ["In capitals", "Gone"], true); await change(what === "Gone" ? "" : what === "In capitals" ? mark + words.toUpperCase() : mark + what); yield* say("Done."); }
    else { await pause(700, signal); const { text, failed } = await change(now); yield* say(failed ? text : now ? "It's changed." : "It's gone."); }
  } else if (/\bnote\b/i.test(asked)) {
    const { text } = await turn.call("note_read", {});
    const what = await turn.ask("Where should it go in the note?", ["At the top", "At the end"], true);
    const line = `- ${/["“](.+)["”]/.exec(asked)?.[1] ?? "Added by the scripted demo"}`;
    await turn.call("note_write", { text: /top/i.test(what) ? text.replace(/\n\n?/, (all) => `${all}${line}\n`) : `${text.trimEnd()}\n${line}\n` });
    yield* say("It's in the note.");
  } else if (/\bfail\b/i.test(asked)) { yield* say("I'll try"); throw new Error("This is what it looks like when an answer fails."); }
  else {
    const files = news.flatMap((m) => m.parts).filter((p) => p.type === "file");
    yield { type: "step", id: "look", title: "Reading what you wrote", state: "running", reads: true };
    await pause(500, signal);
    yield { type: "step", id: "look", title: "Reading what you wrote", state: "done", detail: asked, reads: true };
    yield* say(`There is no model behind this. It's a script that shows what the chat can do${files.length ? `, and it got ${files.length === 1 ? "your file" : `your ${files.length} files`}` : ""}.\n\n1. **Other chats:** write \`start Venue: ask what it costs\`\n2. **The page around it:** write \`put "Book the band" in the note\`\n3. **In place:** point at a line of the note and write \`capitals\`\n4. **A failure:** write \`fail\`\n\n\`\`\`js\nbox.context = () => ({ label: "Launch note", text });\n\`\`\`\n\nWith Claude Code, or an API key, an agent answers in its place.`);
  }
}
