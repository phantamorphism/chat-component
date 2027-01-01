// Which messages are on show when some were edited. An edit replaces nothing: the new version stands beside the old one,
// each with what was said after it, and one line of them is on show. Every message knows the one before it.
import type { Message, Part } from "./protocol";

/** `off`: null while it's on show. Otherwise the greater it is, the later it was on show. `parent`: the number of the one before it, 0 for none. Messages from before there were versions have null, and are simply one after the other. */
export type Row = { seq: number; parent: number | null; off: number | null };

/** The numbers of all messages on the line through this one: those before it, and after it those that were on show last. `rows` has all there are, in order. */
export function line(rows: Row[], seq: number): Set<number> {
  const before = new Map<number, number>(), after = new Map<number, Row[]>();
  let last = 0;
  for (const row of rows) {
    const parent = row.parent ?? last;
    before.set(row.seq, parent); last = row.seq;
    const all = after.get(parent);
    if (all) all.push(row); else after.set(parent, [row]);
  }
  const on = new Set<number>();
  for (let at = seq; at && !on.has(at); at = before.get(at) ?? 0) on.add(at);
  for (let at: number | undefined = seq; at;) {
    at = after.get(at)?.reduce((a, b) => ((b.off ?? Infinity) > (a.off ?? Infinity) ? b : a)).seq;
    if (at) on.add(at);
  }
  return on;
}

/** The chats that were started or told something in these. */
export const toldIn = (messages: Message[]): Set<string> => new Set(messages.flatMap((m) => (m.from.kind === "agent" ? m.parts.flatMap((p) => (p.type === "chat" ? p.chat : [])) : [])));

/** What was done in these messages, and stays so when they aren't on show. */
export function standsOf(messages: Message[]): Extract<Part, { type: "stands" }> | null {
  const parts = messages.filter((m) => m.from.kind === "agent").flatMap((m) => m.parts), chats = new Map<string, string>();
  const done = new Set(parts.flatMap((p) => (p.type === "step" && !p.reads && (p.state !== "failed" || p.cut) ? `${p.title}${p.state !== "done" ? " (stopped in the middle)" : ""}` : [])));
  for (const p of parts) if (p.type === "chat") chats.set(p.chat, p.name);
  return done.size || chats.size ? { type: "stands", done: [...done].slice(-MOST), chats: [...chats].slice(-MOST).map(([id, name]) => ({ id, name })) } : null;
}
const MOST = 30;
