// The page's side of the connection, without anything to look at. A page with an interface of its own can use this and
// leave the rest. It keeps what is to be sent until the server has it, so going offline loses nothing.
import { current } from "../limits";
import type { Acts, AgentInfo, ChatAsk, ChatFrame, ChatInfo, DeskAsk, DeskFrame, FileInfo, Hit, Message, Model, Pick, Use } from "../protocol";

export interface ClientOptions {
  /** Where the server is, such as "/chat". */
  url: string;
  /** Who is there, for a host that doesn't use cookies. Asked for each connection. */
  pass?: () => Promise<string> | string;
}
type Listener = () => void;

/** Something to watch. */
class Store {
  private listeners = new Set<Listener>();
  watch(listener: Listener): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  protected changed(): void { for (const listener of [...this.listeners]) listener(); }
}

const RETRY_MS = [500, 1000, 2000, 5000, 10_000];
/** A WebSocket that comes back. */
class Wire<Ask, Frame> {
  private socket: WebSocket | null = null;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private over = false;
  constructor(private address: string, private options: ClientOptions, private hear: (frame: Frame) => void, private state: (live: boolean) => void) { void this.open(); }
  private async open(): Promise<void> {
    if (this.over) return;
    try {
      const pass = await this.options.pass?.();
      if (this.over) return;
      const at = new URL(this.address, location.href);
      at.protocol = at.protocol === "https:" ? "wss:" : "ws:";
      const socket = this.socket = pass ? new WebSocket(at, ["chat", `pass.${pass}`]) : new WebSocket(at);
      socket.onmessage = ({ data }) => { this.tries = 0; this.state(true); this.hear(JSON.parse(data)); };
      socket.onclose = () => { if (this.socket === socket) { this.socket = null; this.state(false); this.again(); } };
    } catch { this.state(false); this.again(); }
  }
  private again(): void {
    if (this.over) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.open(), RETRY_MS[Math.min(this.tries++, RETRY_MS.length - 1)]);
  }
  /** Now, when the network is back. */
  hurry(): void { if (!this.socket && !this.over) { this.tries = 0; clearTimeout(this.timer); void this.open(); } }
  say(ask: Ask): boolean { if (this.socket?.readyState !== WebSocket.OPEN) return false; this.socket.send(JSON.stringify(ask)); return true; }
  close(): void { this.over = true; clearTimeout(this.timer); this.socket?.close(); this.socket = null; }
}

/** The list, and the chats that are open. */
export class ChatClient extends Store {
  chats: ChatInfo[] = [];
  live = false;
  /** Who is here, as the server knows them. */
  me: { id: string; name: string } | null = null;
  /** Whether the list has come at least once. */
  ready = false;
  private used: Use | null = null;
  private turning: ReturnType<typeof setTimeout> | undefined;
  /** What the server sends for the page around the chat. */
  onhost: (event: { chat: string; name: string; detail: unknown }) => void = () => {};
  /** Called when a chat was deleted, here or anywhere else. */
  ongone: (id: string) => void = () => {};
  private looking: { id: string; resolve(found: { hits: Hit[]; more: boolean } | null): void; reject(e: Error): void } | null = null;
  private wire: Wire<DeskAsk, DeskFrame>;
  private open = new Map<string, OpenChat>();
  private hurry = () => { this.wire.hurry(); for (const chat of this.open.values()) chat.hurry(); };

  constructor(readonly options: ClientOptions) {
    super();
    this.options = { ...options, url: options.url.replace(/\/+$/, "") };
    this.wire = new Wire(`${this.options.url}/live`, this.options, (frame) => this.hear(frame), (live) => {
      if (!live) { this.looking?.reject(new Error("There is no connection.")); this.looking = null; }
      if (live !== this.live) { this.live = live; this.changed(); }
    });
    addEventListener("online", this.hurry);
  }
  private hear(frame: DeskFrame): void {
    if (frame.t === "found") { if (this.looking?.id === frame.id) { this.looking.resolve(frame); this.looking = null; } return; }
    if (frame.t === "gone") { this.chats = this.chats.filter((c) => c.id !== frame.id); this.gone(frame.id); }
    else if (frame.t === "desk") {
      const before = this.chats;
      this.chats = frame.chats; this.ready = true; this.me = frame.me;
      this.count(frame.use ?? null);
      // Deleted while there was no connection.
      for (const { id } of before) if (!this.get(id)) this.gone(id);
    }
    else if (frame.t === "use") { if (this.used && this.used.turn > frame.use.turn) return; this.count(frame.use); }
    else { const at = this.chats.findIndex((c) => c.id === frame.chat.id); if (at < 0) this.chats.push(frame.chat); else this.chats[at] = frame.chat; }
    this.chats.sort((a, b) => Number(b.main) - Number(a.main) || b.at - a.at);
    this.changed();
  }
  private gone(id: string): void { const chat = this.open.get(id); this.open.delete(id); chat?.end(); this.ongone(id); }
  get(id: string): ChatInfo | undefined { return this.chats.find((c) => c.id === id); }
  /** How much this person has used, and how much they may. null: it isn't known. */
  get use(): Use | null { return this.used && current(this.used); }
  private count(use: Use | null): void {
    this.used = use;
    clearTimeout(this.turning);
    // Everything is drawn again when the next day or hour begins. No timer can wait much longer than that.
    if (use) this.turning = setTimeout(() => { this.count(this.use); this.changed(); }, Math.min(...current(use).spans.map((s) => s.ends)) - Date.now() + 500);
  }
  /** Chats with something new in them. */
  get unread(): number { return this.chats.filter((c) => !c.archived && c.seq > c.read && c.state !== "working").length; }

  create(name = "New chat"): string { const id = crypto.randomUUID(); this.wire.say({ t: "new", id, name }); return id; }
  rename(id: string, name: string): void { this.wire.say({ t: "rename", id, name }); }
  archive(id: string, archived = true): void { this.wire.say({ t: "archive", id, archived }); }
  /** Deletes a chat for good, so ask first. false: there is no connection, and nothing was deleted. */
  delete(id: string): boolean { return this.wire.say({ t: "delete", id }); }
  /** Looks for messages in all chats with all of these words. null: something else was looked for before this was done. */
  find(text: string): Promise<{ hits: Hit[]; more: boolean } | null> {
    this.looking?.resolve(null);
    this.looking = null;
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      if (!this.wire.say({ t: "find", id, text })) return reject(new Error("There is no connection."));
      this.looking = { id, resolve, reject };
    });
  }
  read(id: string, seq: number): void { this.wire.say({ t: "read", id, seq }); }
  /** What turns speech into words on the server's side. null: nothing does, so it's up to the browser. */
  async speech(): Promise<{ label: string } | null> {
    const response = await fetch(`${this.options.url}/speech`, { headers: await this.headers() }).catch(() => null);
    if (!response?.ok) throw new Error("There is no connection.");
    return (await response.json() as { service: { label: string } | null }).service;
  }
  /** The words in a recording, a WAV of 16 kHz. Nothing of it is kept. */
  async transcribe(wav: Blob, language: string | null, signal?: AbortSignal): Promise<string> {
    const response = await fetch(`${this.options.url}/speech${language ? `?language=${encodeURIComponent(language)}` : ""}`, { method: "POST", body: wav, signal, headers: { ...await this.headers(), "content-type": "audio/wav" } }).catch(() => null);
    const said = await response?.json().catch(() => null) as { text?: string } | null | undefined;
    if (!response?.ok) throw new Error(said?.text ?? "There is no connection, so what you said is lost.");
    return said?.text ?? "";
  }
  async headers(): Promise<Record<string, string>> { const pass = await this.options.pass?.(); return pass ? { authorization: `Bearer ${pass}` } : {}; }

  chat(id: string): OpenChat {
    let chat = this.open.get(id);
    if (!chat) this.open.set(id, chat = new OpenChat(id, this));
    return chat;
  }
  /** Lets go of a chat that nobody looks at. What is still to be sent goes first. */
  leave(id: string): void { const chat = this.open.get(id); if (chat && !chat.unsent.length) { chat.close(); this.open.delete(id); } }
  close(): void { removeEventListener("online", this.hurry); clearTimeout(this.turning); this.wire.close(); for (const chat of this.open.values()) chat.close(); this.open.clear(); }
}

export class OpenChat extends Store {
  messages: Message[] = [];
  /** Written here, and not with the server yet. */
  unsent: Extract<ChatAsk, { t: "send" }>[] = [];
  more = false;
  activity: string | null = null;
  agents: AgentInfo[] = [];
  needs: string[] = [];
  pick: Pick = { agent: null, model: null };
  models = new Map<string, { models: Model[]; problem?: string }>();
  /** Whether this one goes on by itself when another chat is done. Only the main chat can. */
  acts: Acts = { on: null, rests: false };
  live = false;
  ready = false;
  /** Somebody has deleted it. Nothing comes any more, and nothing can be sent. */
  gone = false;
  /** Older messages have been asked for, before this number. */
  private asked = 0;
  private wire: Wire<ChatAsk, ChatFrame>;

  constructor(readonly id: string, private client: ChatClient) {
    super();
    this.wire = new Wire(`${client.options.url}/live/${id}`, client.options, (frame) => this.hear(frame), (live) => { if (live !== this.live) { this.live = live; this.changed(); } });
  }
  /** Whether somebody is answering. */
  get busy(): boolean { return this.messages.at(-1)?.state === "working" || this.messages.some((m) => m.state === "working"); }
  /** The one that answers here. */
  get agent(): AgentInfo | undefined { return this.agents.find((a) => a.name === this.pick.agent) ?? this.agents[0]; }

  private hear(frame: ChatFrame): void {
    switch (frame.t) {
      case "open": {
        const { messages, more, activity, agents, needs, pick, acts } = frame;
        Object.assign(this, { messages, more, activity, agents, needs, pick, acts, asked: 0, ready: true });
        this.unsent = this.unsent.filter((u) => !messages.some((m) => m.id === u.id));
        for (const ask of this.unsent) this.wire.say(ask);
        break;
      }
      case "older":
        if (frame.messages.length && this.messages.some((m) => m.seq === frame.messages[0]!.seq)) return;
        this.messages = [...frame.messages, ...this.messages]; this.more = frame.more; break;
      case "turned":
        Object.assign(this, { messages: frame.messages, more: frame.more, asked: 0 });
        this.unsent = this.unsent.filter((u) => !frame.messages.some((m) => m.id === u.id));
        break;
      case "taken": this.unsent = this.unsent.filter((u) => u.id !== frame.id); break;
      case "message": {
        const { message } = frame;
        this.unsent = this.unsent.filter((u) => u.id !== message.id);
        const at = this.messages.findIndex((m) => m.seq === message.seq);
        if (at >= 0) this.messages[at] = message;
        // After "try again", the answer that failed is gone, and the new one has its place at the end.
        else this.messages = [...this.messages.filter((m) => !(message.state === "working" && m.from.kind === "agent" && m === this.messages.at(-1) && m.state !== "done")), message];
        break;
      }
      case "add": {
        const part = this.messages.find((m) => m.id === frame.id)?.parts[frame.part];
        if (part?.type === "text") part.text += frame.text;
        break;
      }
      case "activity": this.activity = frame.text; break;
      case "pick": this.pick = frame.pick; break;
      case "acts": this.acts = frame.acts; break;
      case "models": this.models.set(frame.agent, frame); break;
      case "host": this.client.onhost({ chat: this.id, name: frame.name, detail: frame.detail }); return;
    }
    this.changed();
  }
  /** `edits`: the message that this is a new version of. The old one is kept, with what came after it. `thing`: what in the page it's about. Gives back its id. */
  send(text: string, files: FileInfo[] = [], context: { label: string; text: string } | null = null, edits?: string, thing?: { id: string; label: string; text: string }): string {
    const ask = { t: "send" as const, id: crypto.randomUUID(), text, files, context, ...(thing && { thing }), ...(edits && { edits }) };
    this.unsent.push(ask);
    this.wire.say(ask); // if this gets lost, it goes again with the next connection, and the server knows it by its id
    this.changed();
    return ask.id;
  }
  /** Shows the version that this message is in, to everybody who has the chat open. Not while somebody answers. */
  turn(id: string): void { this.wire.say({ t: "turn", id }); }
  stop(): void { this.wire.say({ t: "stop" }); }
  retry(): void { this.wire.say({ t: "retry" }); }
  answer(question: string, text: string): void { this.wire.say({ t: "answer", question, text }); }
  /** Whether the main chat may go on by itself. */
  act(on: boolean): void { this.wire.say({ t: "acts", on }); }
  choose(pick: Pick): void { this.wire.say({ t: "pick", pick }); }
  askModels(agent: string): void { this.wire.say({ t: "models", agent }); }
  older(): void { const [first] = this.messages; if (first && this.more && this.asked !== first.seq && this.wire.say({ t: "older", before: first.seq })) this.asked = first.seq; }
  hurry(): void { this.wire.hurry(); }
  close(): void { this.wire.close(); }
  /** It was deleted. */
  end(): void { this.close(); Object.assign(this, { gone: true, messages: [], unsent: [], more: false, activity: null }); this.changed(); }

  async upload(file: File): Promise<FileInfo> {
    const response = await fetch(`${this.client.options.url}/files/${this.id}?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file, headers: { ...await this.client.headers(), "content-type": file.type || "application/octet-stream" } }).catch(() => null);
    if (!response?.ok) throw new Error((await response?.json().catch(() => null) as { text?: string } | null | undefined)?.text ?? "It can't be uploaded at the moment.");
    return response.json();
  }
  async download(id: string): Promise<Blob> {
    const response = await fetch(`${this.client.options.url}/files/${this.id}/${id}`, { headers: await this.client.headers() });
    if (!response.ok) throw new Error("This file can't be loaded.");
    return response.blob();
  }
}
