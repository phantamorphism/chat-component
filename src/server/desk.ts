// The list of somebody's chats. It knows how each one stands, and it is the only one that can make a chat.
import { DurableObject } from "cloudflare:workers";
import { LIMITS } from "../protocol";
import type { ChatInfo, DeskAsk, DeskFrame, Hit, Limit, Person, Pick as Picked, Use } from "../protocol";
import { wordsOf } from "../words";
import { accountOf, counterOf, here, protocol, send, UNNAMED } from "./chat";
import type { ChatEnv, Setup } from "./chat";
import { Counter } from "./count";
import type { Taken } from "./count";

export const MAIN = "main";
type Row = { id: string; name: string; state: string; at: number; last: string; seq: number; read: number; archived: number };
/** `line`: the numbers of all messages on show, from a chat in which something was edited. */
export type Standing = Partial<Pick<ChatInfo, "state" | "at" | "last" | "seq">> & { line?: number[] };
/** How far somebody has read a chat. `seq`: the last message they have seen of what is on show. `had`: how far it was read when they first came here, whatever was on show. `ends`: as far as they got in versions that aren't on show. */
type Read = { person: string; seq: number; had: number; ends: string };

/** How many messages a search shows, and how many chats it looks through at once. */
const FOUND = 50, AT_ONCE = 12;
/** When to try again to clean up after a deleted chat, in seconds. After the last one it's left at that. */
const AGAIN = [60, 600, 3600, 6 * 3600, 24 * 3600, 7 * 24 * 3600];

export abstract class DeskObject extends DurableObject<ChatEnv> {
  /** What the host gave to serveChat, which makes the class that has it. */
  protected abstract setup: Setup;
  /** What each page looks for at the moment. */
  private looking = new WeakMap<WebSocket, string>();

  constructor(ctx: DurableObjectState, env: ChatEnv) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, name TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'idle', at INTEGER NOT NULL, last TEXT NOT NULL DEFAULT '', seq INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0)");
    // What each person has read. Whoever has nothing here for a chat hasn't seen it.
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS reads (chat TEXT NOT NULL, person TEXT NOT NULL, seq INTEGER NOT NULL, had INTEGER NOT NULL DEFAULT 0, ends TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (chat, person)) WITHOUT ROWID");
    // Deleted chats that aren't cleaned up yet. Only the id is left of them, and that goes too.
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS deleted (id TEXT PRIMARY KEY, tries INTEGER NOT NULL DEFAULT 0, next INTEGER NOT NULL)");
  }
  private get desk(): string { return this.ctx.storage.kv.get<string>("desk")!; }
  private chat(id: string) { return this.env.CHATS.getByName(`${this.desk}/${id}`); }
  private rows(where = "1", ...values: SqlStorageValue[]): ChatInfo[] {
    return this.ctx.storage.sql.exec<Row>(`SELECT * FROM chats WHERE ${where} ORDER BY id = '${MAIN}' DESC, at DESC`, ...values).toArray()
      .map((r) => ({ ...r, state: r.state as ChatInfo["state"], main: r.id === MAIN, archived: !!r.archived }));
  }
  private say(frame: DeskFrame): void { for (const socket of this.ctx.getWebSockets()) if (here(socket)) send(socket, frame); }
  /** Shows everybody how a chat stands, each with what they have read themselves. Or only one person, in all their windows. */
  private tell(id: string, only?: string): void {
    const [chat] = this.rows("id = ?", id);
    if (!chat) return;
    const reads = new Map(this.reads(id).map((r) => [r.person, r.seq]));
    for (const socket of this.ctx.getWebSockets()) {
      const person = here(socket);
      if (person && (only === undefined || person.id === only)) send(socket, { t: "chat", chat: { ...chat, read: reads.get(person.id) ?? 0 } } satisfies DeskFrame);
    }
  }

  // ---- What each person has read ----

  private reads(chat: string): Read[] { return this.ctx.storage.sql.exec<Read>("SELECT person, seq, had, ends FROM reads WHERE chat = ?", chat).toArray(); }
  /** The list as one person sees it. Who comes here for the first time finds as new only what nobody has read yet, and not everything there is. */
  private listOf(person: string): ChatInfo[] {
    const { sql } = this.ctx.storage;
    // Everybody who has been here has something for the main chat, because that is always there.
    if (!sql.exec("SELECT 1 FROM reads WHERE chat = ? AND person = ?", MAIN, person).toArray().length) sql.exec("INSERT OR IGNORE INTO reads (chat, person, seq, had) SELECT id, ?, read, read FROM chats", person);
    const reads = new Map(sql.exec<{ chat: string; seq: number }>("SELECT reads.chat, reads.seq FROM chats JOIN reads ON reads.chat = chats.id AND reads.person = ?", person).toArray().map((r) => [r.chat, r.seq]));
    return this.rows().map((chat) => ({ ...chat, read: reads.get(chat.id) ?? 0 }));
  }
  private saw(id: string, person: string, upTo: number): void {
    const { sql } = this.ctx.storage, [chat] = this.rows("id = ?", id), seq = Math.min(chat?.seq ?? 0, upTo);
    if (!chat || !(seq > 0)) return;
    sql.exec("UPDATE chats SET read = ? WHERE id = ? AND read < ?", seq, id, seq);
    if (sql.exec("INSERT INTO reads (chat, person, seq) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET seq = excluded.seq WHERE seq < excluded.seq", id, person, seq).rowsWritten) this.tell(id, person);
  }
  /** Another version may be on show. Its messages can have lower numbers than what somebody has read in the one before, so a number alone doesn't say whether they have seen it. */
  private shows(id: string, line: number[]): void {
    const on = new Set(line);
    for (const { person, seq, had, ends } of this.reads(id)) {
      const all = [...new Set([...JSON.parse(ends) as number[], seq])].filter((n) => n > had), now = Math.max(had, ...all.filter((n) => on.has(n))), off = JSON.stringify(all.filter((n) => !on.has(n)));
      if (now !== seq || off !== ends) this.ctx.storage.sql.exec("UPDATE reads SET seq = ?, ends = ? WHERE chat = ? AND person = ?", now, off, id, person);
    }
  }

  /** The first time anybody comes here, there is a main chat. */
  async open(desk: string): Promise<void> {
    this.ctx.storage.kv.put("desk", desk);
    if (!this.rows("id = ?", MAIN).length) await this.make(MAIN, "Main");
  }
  /** Twice with one id is once. */
  async make(id: string, name: string): Promise<ChatInfo> {
    if (this.ctx.storage.sql.exec("SELECT 1 FROM deleted WHERE id = ?", id).toArray().length) throw new Error("This chat was deleted.");
    const called = clean(name);
    await this.chat(id).begin(this.desk, id, called, id === MAIN, this.ctx.storage.kv.get<Picked>("pick"));
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO chats (id, name, at) VALUES (?, ?, ?)", id, called, Date.now());
    this.tell(id);
    return this.rows("id = ?", id)[0]!;
  }
  /** Somebody has picked who answers. The next chat starts with that. */
  picked(pick: Picked): void { this.ctx.storage.kv.put("pick", pick); }
  list(): ChatInfo[] { return this.rows(); }

  async rename(id: string, name: string): Promise<void> {
    const [chat] = this.rows("id = ?", id);
    if (!chat || !name.trim()) return;
    this.ctx.storage.sql.exec("UPDATE chats SET name = ? WHERE id = ?", clean(name), id);
    this.tell(id);
    await this.chat(id).called(clean(name));
  }
  archive(id: string, archived: boolean): void {
    if (id === MAIN) return;
    this.ctx.storage.sql.exec("UPDATE chats SET archived = ? WHERE id = ?", archived ? 1 : 0, id);
    this.tell(id);
  }
  /** For good. It's out of the list at once, and what it kept goes right after. If the server goes away in between, the alarm goes on with it. */
  async delete(id: string): Promise<void> {
    const [chat] = this.rows("id = ?", id);
    if (!chat || chat.main) return;
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM chats WHERE id = ?", id);
      this.ctx.storage.sql.exec("DELETE FROM reads WHERE chat = ?", id);
      this.ctx.storage.sql.exec("INSERT OR IGNORE INTO deleted (id, next) VALUES (?, ?)", id, Date.now() + AGAIN[0]! * 1000);
    });
    this.say({ t: "gone", id });
    await this.plan();
    const { owed } = await this.erase(id);
    // The main chat may have said that it waits for this one. It's told, and doesn't act on it: somebody has just decided that.
    if (owed) await this.chat(MAIN).hear(crypto.randomUUID(), id, chat.name, "This chat was deleted before it was done.", false, false);
  }
  private async erase(id: string, last = false): Promise<{ owed: boolean }> {
    const { done, owed } = await this.chat(id).erase(last).catch((e) => { console.error(e); return { done: false, owed: false }; });
    if (done || last) this.ctx.storage.sql.exec("DELETE FROM deleted WHERE id = ?", id);
    return { owed };
  }
  private async plan(): Promise<void> {
    const [first] = this.ctx.storage.sql.exec<{ next: number }>("SELECT next FROM deleted ORDER BY next LIMIT 1").toArray();
    if (first) await this.ctx.storage.setAlarm(first.next);
  }
  async alarm(): Promise<void> {
    for (const { id, tries } of this.ctx.storage.sql.exec<{ id: string; tries: number }>("SELECT id, tries FROM deleted WHERE next <= ?", Date.now()).toArray()) {
      this.ctx.storage.sql.exec("UPDATE deleted SET tries = ?, next = ? WHERE id = ?", tries + 1, Date.now() + (AGAIN[tries + 1] ?? 0) * 1000, id);
      await this.erase(id, tries + 1 >= AGAIN.length);
    }
    await this.plan();
  }

  /** Looks through the chats, the ones where something happened last first, until there is enough. null: the page looks for something else by now. */
  private async find(text: string, wanted: () => boolean): Promise<{ hits: Hit[]; more: boolean } | null> {
    const words = wordsOf(text.slice(0, LIMITS.find)), hits: Hit[] = [];
    let more = false;
    if (!words.length) return { hits, more };
    const ids = this.ctx.storage.sql.exec<{ id: string }>("SELECT id FROM chats WHERE seq > 0 ORDER BY at DESC").toArray().map((r) => r.id);
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      if (hits.length >= FOUND) { more = true; break; }
      const found = await Promise.all(ids.slice(i, i + AT_ONCE).map((id) => this.chat(id).find(words).catch((e) => { console.error(e); return { hits: [], more: false }; })));
      if (!wanted()) return null;
      for (const f of found) { hits.push(...f.hits); more ||= f.more; }
    }
    hits.sort((a, b) => b.at - a.at);
    return { hits: hits.slice(0, FOUND), more: more || hits.length > FOUND };
  }

  // ---- For the main chat ----

  private known(id: string): ChatInfo {
    const [chat] = this.rows("id = ? AND id <> ?", id, MAIN);
    if (!chat) throw new Error(`There is no chat with the id ${id}. chat_list has them.`);
    return chat;
  }
  async tellChat(id: string, text: string, person: Person): Promise<ChatInfo> {
    const chat = this.known(id);
    if (chat.archived) this.archive(id, false);
    if (!(await this.chat(id).tell(crypto.randomUUID(), text, person))) throw new Error("This chat was deleted.");
    return chat;
  }
  async readChat(id: string, count: number) { this.known(id); return await this.chat(id).last(count); }
  async stopChat(id: string): Promise<boolean> { this.known(id); return await this.chat(id).halt(); }

  // ---- For the chats ----

  /** How a chat stands. */
  stands(id: string, { line, ...now }: Standing): void {
    const [chat] = this.rows("id = ?", id);
    if (!chat) return;
    const { state, at, last, seq } = { ...chat, ...now };
    this.ctx.storage.sql.exec("UPDATE chats SET state = ?, at = ?, last = ?, seq = ? WHERE id = ?", state, at, last, seq, id);
    if (line) this.shows(id, line);
    this.tell(id);
  }
  /** What came of something the main chat asked for. `answer`: which one it was, so that it hears of it once. `wakes`: it may act on that by itself. */
  async heard(answer: string, id: string, name: string, text: string, ok: boolean, wakes: boolean): Promise<void> {
    if (this.rows("id = ?", id).length) await this.chat(MAIN).hear(answer, id, name, text, ok, wakes);
  }
  /** Something was edited in a chat, so answers that the main chat knows are no longer there, or are again. */
  async turned(gone: string[], back: string[]): Promise<void> { await this.chat(MAIN).mark(gone, back); }

  // ---- What somebody uses. This is asked of the object that counts for an account, see counterOf. ----

  private counter: Counter | null = null;
  private get counts(): Counter { return this.counter ??= new Counter(this.ctx.storage); }
  use(limits: Limit[]): Use { return this.counts.use(limits); }
  begin(id: string, limits: Limit[]): { may: boolean; use: Use } { return this.counts.begin(id, limits); }
  took(id: string, taken: Taken, guess: boolean, limits: Limit[]): Use { this.counts.took(id, taken, guess); return this.counts.use(limits); }
  drop(id: string, limits: Limit[]): Use { this.counts.drop(id); return this.counts.use(limits); }

  /** And this of the desk with the chats: it shows it to those whom it's about. */
  showUse(account: string, use: Use): void {
    for (const socket of this.ctx.getWebSockets()) { const person = here(socket); if (person && accountOf(person) === account) send(socket, { t: "use", use: seenBy(person, use) } satisfies DeskFrame); }
  }

  // ---- Pages ----

  async fetch(request: Request): Promise<Response> {
    const person = JSON.parse(decodeURIComponent(request.headers.get("x-chat-person")!)) as Person;
    // The list is there also when this can't be told.
    const use = await this.setup.limits(person, this.env).then((limits) => counterOf(this.env, accountOf(person)).use(limits)).catch((e) => { console.error(e); return undefined; });
    const [theirs, ours] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(ours);
    ours.serializeAttachment(person);
    send(ours, { t: "desk", me: { id: person.id, name: person.name }, chats: this.listOf(person.id), ...(use && { use: seenBy(person, use) }) } satisfies DeskFrame);
    return new Response(null, { status: 101, webSocket: theirs, headers: protocol(request) });
  }
  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const person = here(socket);
    if (!person) return;
    if (typeof data !== "string" || data.length > 10_000) return;
    let ask: DeskAsk;
    try { ask = JSON.parse(data); } catch { return; }
    if (typeof ask?.id !== "string" || !/^[\w-]{1,64}$/.test(ask.id)) return;
    if (ask.t === "new" && ask.id !== MAIN) await this.make(ask.id, String(ask.name ?? ""));
    else if (ask.t === "rename") await this.rename(ask.id, String(ask.name ?? ""));
    else if (ask.t === "archive") this.archive(ask.id, ask.archived === true);
    else if (ask.t === "delete") await this.delete(ask.id);
    else if (ask.t === "find") {
      this.looking.set(socket, ask.id);
      const found = await this.find(String(ask.text ?? ""), () => this.looking.get(socket) === ask.id);
      if (found) send(socket, { t: "found", id: ask.id, ...found } satisfies DeskFrame);
    }
    else if (ask.t === "read") this.saw(ask.id, person.id, Number(ask.seq) || 0);
  }
  webSocketClose(socket: WebSocket, code: number): void { try { socket.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* it is closed */ } }
}
const seenBy = (person: Person, use: Use): Use => ({ ...use, ...(accountOf(person) !== person.id && { shared: true }) });
const clean = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, LIMITS.name) || UNNAMED;
