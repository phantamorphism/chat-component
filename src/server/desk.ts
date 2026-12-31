// The list of somebody's chats. It knows how each one stands, and it is the only one that can make a chat.
import { DurableObject } from "cloudflare:workers";
import { LIMITS } from "../protocol";
import type { ChatInfo, DeskAsk, DeskFrame, Person, Pick as Picked } from "../protocol";
import { here, protocol, send, UNNAMED } from "./chat";
import type { ChatEnv } from "./chat";

export const MAIN = "main";
type Row = { id: string; name: string; state: string; at: number; last: string; seq: number; read: number; archived: number };
export type Standing = Partial<Pick<ChatInfo, "state" | "at" | "last" | "seq">>;

export class DeskObject extends DurableObject<ChatEnv> {
  constructor(ctx: DurableObjectState, env: ChatEnv) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, name TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'idle', at INTEGER NOT NULL, last TEXT NOT NULL DEFAULT '', seq INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0)");
  }
  private get desk(): string { return this.ctx.storage.kv.get<string>("desk")!; }
  private chat(id: string) { return this.env.CHATS.getByName(`${this.desk}/${id}`); }
  private rows(where = "1", ...values: SqlStorageValue[]): ChatInfo[] {
    return this.ctx.storage.sql.exec<Row>(`SELECT * FROM chats WHERE ${where} ORDER BY id = '${MAIN}' DESC, at DESC`, ...values).toArray()
      .map((r) => ({ ...r, state: r.state as ChatInfo["state"], main: r.id === MAIN, archived: !!r.archived }));
  }
  private tell(id: string): void {
    const [chat] = this.rows("id = ?", id);
    if (chat) for (const socket of this.ctx.getWebSockets()) if (here(socket)) send(socket, { t: "chat", chat } satisfies DeskFrame);
  }

  /** The first time anybody comes here, there is a main chat. */
  async open(desk: string): Promise<void> {
    this.ctx.storage.kv.put("desk", desk);
    if (!this.rows("id = ?", MAIN).length) await this.make(MAIN, "Main");
  }
  /** Twice with one id is once. */
  async make(id: string, name: string): Promise<ChatInfo> {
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
    await this.chat(id).begin(this.desk, id, clean(name), chat.main);
    this.tell(id);
  }
  archive(id: string, archived: boolean): void {
    if (id === MAIN) return;
    this.ctx.storage.sql.exec("UPDATE chats SET archived = ? WHERE id = ?", archived ? 1 : 0, id);
    this.tell(id);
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
    await this.chat(id).tell(crypto.randomUUID(), text, person);
    return chat;
  }
  async readChat(id: string, count: number) { this.known(id); return await this.chat(id).last(count); }
  async stopChat(id: string): Promise<boolean> { this.known(id); return await this.chat(id).halt(); }

  // ---- For the chats ----

  /** How a chat stands. */
  stands(id: string, now: Standing): void {
    const [chat] = this.rows("id = ?", id);
    if (!chat) return;
    const { state, at, last, seq } = { ...chat, ...now };
    this.ctx.storage.sql.exec("UPDATE chats SET state = ?, at = ?, last = ?, seq = ? WHERE id = ?", state, at, last, seq, id);
    this.tell(id);
  }
  /** What came of something the main chat asked for. */
  async heard(id: string, name: string, text: string, ok: boolean): Promise<void> { await this.chat(MAIN).hear(crypto.randomUUID(), id, name, text, ok); }

  // ---- Pages ----

  async fetch(request: Request): Promise<Response> {
    const person = JSON.parse(decodeURIComponent(request.headers.get("x-chat-person")!)) as Person;
    const [theirs, ours] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(ours);
    ours.serializeAttachment(person);
    send(ours, { t: "desk", me: { id: person.id, name: person.name }, chats: this.rows() } satisfies DeskFrame);
    return new Response(null, { status: 101, webSocket: theirs, headers: protocol(request) });
  }
  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (!here(socket)) return;
    if (typeof data !== "string" || data.length > 10_000) return;
    let ask: DeskAsk;
    try { ask = JSON.parse(data); } catch { return; }
    if (typeof ask?.id !== "string" || !/^[\w-]{1,64}$/.test(ask.id)) return;
    if (ask.t === "new" && ask.id !== MAIN) await this.make(ask.id, String(ask.name ?? ""));
    else if (ask.t === "rename") await this.rename(ask.id, String(ask.name ?? ""));
    else if (ask.t === "archive") this.archive(ask.id, ask.archived === true);
    else if (ask.t === "read") {
      const { rowsWritten } = this.ctx.storage.sql.exec("UPDATE chats SET read = MIN(seq, ?) WHERE id = ? AND read < MIN(seq, ?)", Number(ask.seq) || 0, ask.id, Number(ask.seq) || 0);
      if (rowsWritten) this.tell(ask.id);
    }
  }
  webSocketClose(socket: WebSocket, code: number): void { try { socket.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* it is closed */ } }
}
const clean = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, LIMITS.name) || UNNAMED;
