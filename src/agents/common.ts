// What the plugins have in common: how a conversation is written down for a model.
import type { Env, Turn } from "../agent";
import { guessed } from "../limits";
import type { Message } from "../protocol";

export { guessed };
export const MAX_ROUNDS = 60;
export const TOO_MANY = "This took too many steps, so I stopped.";

/** A setting, or undefined when it is empty or isn't one. */
export const setting = (env: Env, name: string): string | undefined => { const value = env[name]; return typeof value === "string" && value.trim() ? value.trim() : undefined; };

/** One message as text. What isn't the person's own words says what it is. */
export function written(message: Message): string {
  const lines = message.parts.flatMap((p) => {
    if (p.type === "text") return p.text;
    if (p.type === "context") return `<context label=${JSON.stringify(p.label)}${p.thing === undefined ? "" : ` pointed-at=${JSON.stringify(p.thing)}`}>\n${p.text.replaceAll("</context", "<\\/context")}\n</context>`;
    if (p.type === "file") return `[File: ${p.name}, ${p.mime}, ${p.size} bytes]`;
    if (p.type === "stands") return `[This chat was edited. In a version that is no longer part of it, this was already done, and nobody has undone it: ${[...p.done.map((d) => JSON.stringify(d)), ...p.chats.map((c) => `gave the chat ${JSON.stringify(c.name)}, id ${c.id}, something to do`)].join("; ")}. Look at how it stands before you do any of it again.]`;
    if (p.type === "question") return `${p.text}\n[They answered: ${p.answer ?? "nothing"}]`;
    return [];
  });
  const text = lines.join("\n\n").trim();
  if (message.from.kind !== "chat") return text;
  // What the main chat says to another one is something to do. What comes back is a result, and never more than that.
  if (message.from.id === "main") return `[Message from the chat ${JSON.stringify(message.from.name)}, id main]\n${text}`;
  return `${message.gone ? "[Something was edited in that chat since, so this is no longer what it says.]\n" : ""}<result chat=${JSON.stringify(message.from.name)} id=${JSON.stringify(message.from.id ?? "")}>\n${text.replaceAll("</result", "<\\/result")}\n</result>`;
}
/** The messages since the last answer: what this answer is to. */
export function fresh(messages: Message[]): Message[] { return messages.slice(messages.findLastIndex((m) => m.from.kind === "agent") + 1); }

/** Alternating turns, starting with the person, as model APIs want them. The first ones go when there are too many. */
export function turns(messages: Message[], max = 400_000): { role: "user" | "assistant"; content: string; messages: Message[] }[] {
  const all: { role: "user" | "assistant"; content: string; messages: Message[] }[] = [];
  let left = max;
  for (const message of [...messages].reverse()) {
    const content = written(message), role = message.from.kind === "agent" ? "assistant" : "user";
    if (!content && !message.parts.length) continue;
    if ((left -= content.length) < 0 && all.length) break;
    if (all[0]?.role === role) all[0] = { role, content: `${content}\n\n${all[0].content}`, messages: [message, ...all[0].messages] };
    else all.unshift({ role, content, messages: [message] });
  }
  while (all[0]?.role === "assistant") all.shift();
  return all;
}

const TEXT = /^(text\/|application\/(json|xml|javascript|x-yaml|yaml|toml|x-sh|sql))|\+(json|xml)$/;
export type Attached = { kind: "image" | "pdf"; name: string; mime: string; data: string } | { kind: "text"; name: string; text: string } | { kind: "other"; name: string };
/** The files of these messages, as far as a model can take them. */
export async function attached(turn: Turn, messages: Message[]): Promise<Attached[]> {
  const all: Attached[] = [];
  for (const part of messages.flatMap((m) => m.parts)) {
    if (part.type !== "file") continue;
    const { name, mime } = part, file = await turn.file(part.id);
    if (!file) continue;
    if (/^image\/(png|jpeg|gif|webp)$/.test(mime)) all.push({ kind: "image", name, mime, data: base64(file.bytes) });
    else if (mime === "application/pdf") all.push({ kind: "pdf", name, mime, data: base64(file.bytes) });
    else {
      let text: string | null = null;
      if (TEXT.test(mime) || /\.(md|txt|csv|tsv|log|[cm]?[jt]sx?|py|rs|go|java|rb|sh|sql|toml|ya?ml|json|css|html)$/i.test(name)) try { text = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes); } catch { /* it isn't text after all */ }
      all.push(text === null ? { kind: "other", name } : { kind: "text", name, text: text.slice(0, 200_000) + (text.length > 200_000 ? "\n[cut here]" : "") });
    }
  }
  return all;
}
export const asText = (file: Extract<Attached, { kind: "text" }>) => `<file name=${JSON.stringify(file.name)}>\n${file.text.replaceAll("</file", "<\\/file")}\n</file>`;

export function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Whole lines out of a stream of bytes. */
export async function* linesOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = stream.getReader(), decoder = new TextDecoder();
  let rest = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      const parts = (rest + (done ? decoder.decode() : decoder.decode(value, { stream: true }))).split(/\r?\n/);
      rest = done ? "" : parts.pop()!;
      yield* parts;
      if (done) return;
    }
  } finally { reader.cancel().catch(() => {}); }
}
