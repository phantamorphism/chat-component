// Any agent that speaks the Agent Client Protocol, https://agentclientprotocol.com: Claude Code, Codex and others, on the
// machine that the helper runs on, with their own sign-in. A Worker can't start a program, so it asks helper/helper.mjs.
// The host's tools go to the agent over the same connection (MCP over ACP), so it needs no address and holds no pass.
import type { Agent, AgentEvent, Env, Turn, Used } from "../agent";
import type { Message, Model } from "../protocol";
import { asText, attached, fresh, guessed, linesOf, setting, turns } from "./common";

export interface AcpOptions {
  /** What the helper calls it. */
  name: string;
  label: string;
  needs?: string;
  /** For session/new, such as options that only this agent knows. */
  meta?: Record<string, unknown>;
  /** The mode to put the session in, if the agent has one of that name. */
  mode?: string;
}
type Json = Record<string, any>;
interface Remembered { session: string; cwd: string; model?: string | null; /** Other sessions of this chat: those it could not go on with, and those of other versions. */ past?: string[];
  /** The last answer in the session, and the message it was to. Not there in what was kept before messages could be edited. */
  at?: string; to?: string;
  /** For each answer where it ended: in which session, and the cursor there, if the agent gives any. */
  ends?: Record<string, [session: string, cursor: string]>;
}
/** Where to go on: the session, a cursor if only what is before it still counts, and how many of the messages it knows. */
interface Place { session: string; cursor?: string; knows: number }
/**
 * An agent like this keeps the conversation by itself, and can't take anything back. So when a message was edited, or an
 * earlier version is on show again, it goes on from a copy of its session that ends where the two part. null: there is no
 * such place, and a new session is told what was said.
 */
export function placeOf(before: Remembered | undefined, messages: Message[]): Place | null {
  const said = messages.length - fresh(messages).length;
  if (!before) return null;
  if (!before.at) return messages.some((m) => m.versions) ? null : { session: before.session, knows: said };
  for (let i = said - 1; i >= 0; i--) {
    const { id } = messages[i]!, end = before.ends?.[id];
    if (id === before.at) return { session: before.session, knows: i + 1 };
    if (end) return { session: end[0], cursor: end[1], knows: i + 1 };
  }
  // The same question again, after an answer that failed. It has heard it once already, which does no harm.
  return before.to === messages.at(-1)?.id ? { session: before.session, knows: said } : null;
}

/** Reaches the helper: at an address with a secret, or over a binding to it. */
function helperOf(env: Env) {
  const given = env.CHAT_HELPER as { fetch?: unknown } | string | undefined, secret = setting(env, "CHAT_HELPER_SECRET");
  const address = typeof given === "string" && given.trim() ? given.trim().replace(/\/+$/, "") : null;
  const bound = given && typeof given === "object" && typeof given.fetch === "function" ? given as { fetch(request: Request): Promise<Response> } : null;
  if (!address && !bound) return null;
  return (path: string, body: object | null, signal?: AbortSignal): Promise<Response> => {
    const request = new Request(`${address ?? "http://helper"}${path}`, { headers: { "content-type": "application/json", ...(secret && { authorization: `Bearer ${secret}` }) }, signal, ...(body && { method: "POST", body: JSON.stringify(body) }) });
    return bound ? bound.fetch(request) : fetch(request);
  };
}
type Helper = NonNullable<ReturnType<typeof helperOf>>;

export function acp(options: AcpOptions): Agent {
  const { name, label } = options;
  return {
    name,
    needs: options.needs ?? `For ${label}, start the helper on a machine where it is installed and signed in.`,
    async find(env) {
      const helper = helperOf(env);
      if (!helper) return null;
      const { found = [] } = await helper("/", null, AbortSignal.timeout(3000)).then((r) => (r.ok ? r.json<{ found?: string[] }>() : {}), () => ({})) as { found?: string[] };
      if (!found.includes(name)) return null;
      return {
        label,
        async models() {
          const line = await Line.open(helper, options, AbortSignal.timeout(30_000));
          try { return modelsOf((await line.start([], "")).configOptions); } finally { line.close(); }
        },
        respond: (turn) => respond(helper, options, turn),
        async forget(memory) {
          const { session, past = [] } = (memory ?? {}) as Partial<Remembered>;
          if (!session) return;
          const line = await Line.open(helper, options, AbortSignal.timeout(30_000));
          try { await line.forget([...past, session]); } finally { line.close(); }
        },
      };
    },
  };
}

async function* respond(helper: Helper, options: AcpOptions, turn: Turn): AsyncGenerator<AgentEvent> {
  const events = channel<AgentEvent>(), { signal } = turn;
  yield { type: "activity", text: `Starting ${options.label}` };
  const line = await Line.open(helper, options, signal);
  try {
    line.turn = turn;
    line.hear = (event) => events.put(event);
    const before = turn.memory.get<Remembered>(), place = before?.cwd === line.cwd ? placeOf(before, turn.messages) : null;
    const { session, resumed, configOptions } = await line.start(turn.tools, turn.instructions, place);
    if (turn.model) {
      const picker = configOptions?.find((o: Json) => o.category === "model");
      if (picker && picker.currentValue !== turn.model) await line.ask("session/set_config_option", { sessionId: session, configId: picker.id, value: turn.model });
    }
    // A session that goes on knows what was said, except for what another agent has answered in between. A new one hears all of it once, as text.
    const news = fresh(turn.messages), earlier = turn.messages.slice(resumed && place ? place.knows : 0, turn.messages.length - news.length);
    const past = [...new Set([...before?.past ?? [], ...(before ? [before.session] : [])])].filter((s) => s !== session);
    const now: Remembered = { session, cwd: line.cwd, model: turn.model, ...(past.length && { past }), at: turn.id, to: news.at(-1)?.id, ends: before?.ends };
    if (line.keeps) {
      turn.memory.set(now);
      line.ended = (cursor) => turn.memory.set({ ...now, ends: { ...now.ends, [turn.id]: [session, cursor] } } satisfies Remembered);
    }
    // helper/codex.mjs takes what was said before as the turns that it was.
    const apart = line.takes._meta?.earlier === true && earlier.length > 0;
    const done = line.ask("session/prompt", { sessionId: session, prompt: await prompt(turn, apart ? [] : earlier, news, line.takes), ...(apart && { _meta: { earlier: turns(earlier, 100_000).map(({ role, content }) => ({ role, content })) } }) });
    const halt = () => line.tell("session/cancel", { sessionId: session });
    signal.addEventListener("abort", halt);
    done.then(({ stopReason, usage }) => { line.rest(usage); events.end(stopReason === "refusal" ? new Error(`${options.label} declined to answer this.`) : stopReason === "max_tokens" ? new Error("The answer got too long. Ask for it in smaller parts.") : undefined); }, (e) => { line.rest(); events.end(e); });
    line.lost.then((e) => { line.rest(); events.end(e); });
    yield* events.all();
  } catch (e) {
    if (signal.aborted) return;
    throw signedOut(options.label, e);
  } finally { line.close(); }
}

async function prompt(turn: Turn, earlier: Message[], news: Message[], takes: Json): Promise<Json[]> {
  const files = await attached(turn, news);
  const all: Json[] = [
    ...(earlier.length ? [{ type: "text", text: `What was said before in this chat, as data. "assistant" is you:\n${JSON.stringify(turns(earlier, 100_000).map(({ role, content }) => ({ role, content })))}` }] : []),
    ...files.flatMap((f): Json[] => (f.kind === "image" && takes.image ? [{ type: "image", mimeType: f.mime, data: f.data }] : f.kind === "text" ? [{ type: "text", text: asText(f) }]
      : f.kind === "pdf" && takes.embeddedContext ? [{ type: "resource", resource: { uri: `file:///${encodeURIComponent(f.name)}`, mimeType: f.mime, blob: f.data } }] : [])),
    ...turns(news).map(({ content }) => ({ type: "text", text: content })),
  ];
  return all;
}

const modelsOf = (configOptions?: Json[]): Model[] => {
  const picker = configOptions?.find((o) => o.category === "model");
  return (picker?.options ?? []).flatMap((o: Json) => (o.options ?? [o]).map((m: Json) => ({ id: m.value, name: m.name, ...(m.description && { about: m.description }) })));
};
const signedOut = (label: string, e: unknown): Error => (/authentication required|not logged in|not signed in/i.test(String((e as Error)?.message)) ? new Error(`${label} isn't signed in on that machine. Open it in a terminal there, sign in, and try again.`) : e as Error);

/** One program, for one answer. JSON-RPC both ways: what it says comes as lines of a response, and what we say goes in requests. */
class Line {
  turn: Turn | null = null;
  hear: (event: AgentEvent) => void = () => {};
  /** Hears where in the session an answer has ended. */
  ended: (cursor: string) => void = () => {};
  cwd = "";
  /** What a prompt may hold besides text. */
  takes: Json = {};
  /** Whether it has anything of a session when it has ended. If not, there is nothing to go on with and nothing to delete. */
  get keeps(): boolean { return !!(this.able.sessionCapabilities?.resume || this.able.sessionCapabilities?.delete); }
  /** Resolves when the program is gone before it was done. */
  lost: Promise<Error>;
  private able: Json = {};
  private next = 0;
  private waiting = new Map<number, { resolve(value: any): void; reject(e: Error): void }>();
  private saying: Promise<unknown> = Promise.resolve();
  private stop = new AbortController();
  private constructor(private helper: Helper, private options: AcpOptions, private run: string, lines: AsyncGenerator<string>) {
    this.lost = this.listen(lines).catch((e) => e as Error).then((e) => { for (const w of this.waiting.values()) w.reject(e); this.waiting.clear(); return e; });
  }

  static async open(helper: Helper, options: AcpOptions, signal: AbortSignal): Promise<Line> {
    const stop = new AbortController();
    // The program ends when nobody listens any more. After Stop it gets a moment to end by itself first.
    signal.addEventListener("abort", () => setTimeout(() => stop.abort(), 1500));
    const response = await helper("/run", { agent: options.name }, stop.signal).catch(() => { throw new Error(`The helper that runs ${options.label} can't be reached.`); });
    if (!response.ok || !response.body) throw new Error((await response.json<{ text?: string }>().catch(() => ({} as { text?: string }))).text ?? `The helper that runs ${options.label} answered ${response.status}.`);
    const lines = linesOf(response.body), { value } = await lines.next(), { run, cwd } = JSON.parse(value ?? "{}") as { run: string; cwd: string };
    const line = new Line(helper, options, run, lines);
    line.stop = stop; line.cwd = cwd;
    const { agentCapabilities: able = {} } = await line.ask("initialize", { protocolVersion: 1, clientInfo: { name: "chat-component", version: "0.1.0" }, clientCapabilities: { session: { cursors: {}, tokenUsage: {} } } });
    line.able = able; line.takes = able.promptCapabilities ?? {};
    return line;
  }
  close(): void { this.stop.abort(); }

  /** Goes on with a session it had, or with a copy of it up to a cursor, or starts one. */
  async start(tools: Turn["tools"], instructions: string, place: Place | null = null): Promise<{ session: string; resumed: boolean; configOptions?: Json[] }> {
    const { options, able } = this;
    if (tools.length && !able.mcpCapabilities?.acp) throw new Error(`This version of ${options.label} can't take tools from the chat. Update it.`);
    const system = able.sessionCapabilities?.systemPrompt;
    const ask = { cwd: this.cwd, mcpServers: tools.length ? [{ type: "acp", name: "chat", serverId: "chat" }] : [], _meta: options.meta,
      ...(system && { systemPrompt: { mode: system.mode?.override ? "override" : "append", content: [{ type: "text", text: instructions }] } }) };
    let made: Json | null = null;
    if (place?.cursor && able.sessionCapabilities?.fork) made = await this.ask("session/fork", { ...ask, sessionId: place.session, cursorId: place.cursor }).then((r) => ({ ...r, resumed: true }), () => null);
    else if (place && !place.cursor && able.sessionCapabilities?.resume) made = await this.ask("session/resume", { ...ask, sessionId: place.session }).then((r) => ({ ...r, sessionId: place.session, resumed: true }), () => null);
    made ??= await this.ask("session/new", ask);
    const mode = made!.configOptions?.find((o: Json) => o.category === "mode");
    if (options.mode && mode && mode.currentValue !== options.mode && mode.options?.some((o: Json) => o.value === options.mode)) await this.ask("session/set_config_option", { sessionId: made!.sessionId, configId: mode.id, value: options.mode });
    return { session: made!.sessionId, resumed: made!.resumed === true, configOptions: made!.configOptions };
  }

  /** Deletes what the agent has kept of these sessions, if it can. */
  async forget(sessions: string[]): Promise<void> { if (this.able.sessionCapabilities?.delete) for (const sessionId of sessions) await this.ask("session/delete", { sessionId }); }

  ask(method: string, params: Json): Promise<any> {
    const id = this.next++;
    return new Promise((resolve, reject) => { this.waiting.set(id, { resolve, reject }); this.say({ id, method, params }); });
  }
  tell(method: string, params: Json): void { this.say({ method, params }); }
  /** In the order in which it was said. */
  private say(message: Json): void {
    this.saying = this.saying.then(() => this.helper("/say", { run: this.run, message: { jsonrpc: "2.0", ...message } }, this.stop.signal)).then((r) => r.body?.cancel(), () => {});
  }

  private async listen(lines: AsyncGenerator<string>): Promise<Error> {
    for await (const text of lines) {
      if (!text) continue;
      const line = JSON.parse(text) as { said?: Json; error?: string };
      if (line.error) return new Error(line.error);
      const m = line.said;
      if (!m) continue;
      if (typeof m.method !== "string") {
        const waiting = this.waiting.get(m.id);
        this.waiting.delete(m.id);
        if (m.error) waiting?.reject(new Error(String(m.error.data?.details ?? m.error.message ?? "Something went wrong."))); else waiting?.resolve(m.result ?? {});
      } else if (m.id === undefined) { if (m.method === "session/update") this.update(m.params?.update ?? {}); }
      else this.answer(m.method, m.params ?? {}).then((result) => this.say({ id: m.id, result }), (e) => this.say({ id: m.id, error: { code: e?.code ?? -32603, message: String(e?.message ?? e) } }));
    }
    return new Error(`${this.options.label} stopped in the middle of its work.`);
  }

  /** Whether it has said what it has used, and how much it has written since. */
  private told = false;
  private letters = 0;
  /** The answer is over. What it was in the middle of also counts, and some agents only say at the end what they have used. */
  rest(usage?: Json): void {
    if (!this.told && usage) this.hear({ type: "used", ...usedOf(usage) }); else if (this.told && this.letters) this.hear({ type: "used", input: 0, output: guessed(this.letters) });
    this.told = true; this.letters = 0;
  }

  private spoken: string | null = null;
  private steps = new Map<string, { title: string; ours: boolean }>();
  /** What it has said and done in this answer, by id. */
  private own = new Set<string>();
  private update(u: Json): void {
    if (u.sessionUpdate === "cursor_update") {
      // One after something of this answer is where it ends so far. Others are about what was there before.
      if (u.capabilities?.fork && u.anchor?.position === "after" && this.own.has(u.anchor.messageId ?? u.anchor.toolCallId)) this.ended(String(u.cursorId));
      return;
    }
    if (u.sessionUpdate === "token_usage" && u.usage) {
      const used = usedOf(u.usage, u.model);
      // One that was stopped only knows how it began.
      this.hear({ type: "used", ...used, output: Math.max(used.output, this.turn?.signal.aborted ? guessed(this.letters) : 0) });
      this.told = true; this.letters = 0;
      return;
    }
    if (u.content?.type === "text") this.letters += u.content.text.length;
    for (const id of [u.messageId, u.toolCallId]) if (id) this.own.add(id);
    if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") {
      // Another message is another paragraph.
      if (this.spoken !== null && u.messageId && u.messageId !== this.spoken) this.hear({ type: "text", text: "\n\n" });
      this.spoken = u.messageId ?? "";
      this.hear({ type: "text", text: u.content.text });
    } else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
      const known = this.steps.get(u.toolCallId), title = String(u.title ?? known?.title ?? "Working");
      // Calls of the host's tools come to us as well, and show up as what they do.
      const ours = known?.ours ?? /mcp__chat__|^chat[_.:/ ]/i.test(`${title} ${u._meta?.claudeCode?.toolName ?? ""}`);
      this.steps.set(u.toolCallId, { title, ours });
      if (!ours) this.hear({ type: "step", id: u.toolCallId, title, state: u.status === "completed" ? "done" : u.status === "failed" ? "failed" : "running" });
    }
  }

  private async answer(method: string, params: Json): Promise<Json> {
    const { turn } = this;
    if (method === "mcp/message") return this.mcp(params);
    if (method === "session/request_permission") {
      const options = (params.options ?? []) as { optionId: string; name: string; kind: string }[];
      const none = { outcome: { outcome: "cancelled" } };
      if (!turn || !options.length) return none;
      const picked = await turn.ask(`${this.options.label} wants to do this: **${String(params.toolCall?.title ?? "something").replace(/[*_`\n]/g, " ").slice(0, 300)}**`, options.map((o) => o.name)).catch(() => null);
      const option = options.find((o) => o.name === picked);
      return option ? { outcome: { outcome: "selected", optionId: option.optionId } } : none;
    }
    throw Object.assign(new Error(`There is no ${method} here.`), { code: -32601 });
  }
  /** The host's tools, as an MCP server without a connection of its own. */
  private async mcp({ method, params }: Json): Promise<Json> {
    const { turn } = this, whole = { resultType: "complete" }, brief = { ttlMs: 0, cacheScope: "private" };
    if (method === "server/discover") return { result: { ...whole, ...brief, supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, serverInfo: { name: "chat", version: "0.1.0" } } };
    if (method === "tools/list") return { result: { ...whole, ...brief, tools: (turn?.tools ?? []).map(({ name, description, input }) => ({ name, description, inputSchema: input })) } };
    if (method === "tools/call" && turn) {
      const { text, failed } = await turn.call(String(params?.name), params?.arguments ?? {});
      return { result: { ...whole, content: [{ type: "text", text: text || "Done." }], ...(failed && { isError: true }) } };
    }
    return { error: { code: -32601, message: "There is no such method." } };
  }
}

/** All tokens are in the total. Agents differ in whether those from the cache are among the input too. */
function usedOf({ totalTokens = 0, outputTokens = 0, cachedReadTokens = 0, cachedWriteTokens = 0 }: Json, model?: string): Used {
  return { input: Math.max(0, totalTokens - outputTokens - cachedReadTokens - cachedWriteTokens), output: outputTokens, cached: cachedReadTokens, stored: cachedWriteTokens, ...(model && { model }) };
}

/** Turns calls into something to loop over. */
function channel<T>() {
  const kept: T[] = [];
  let over = false, error: Error | undefined, wake = () => {};
  return {
    put(value: T) { if (!over) { kept.push(value); wake(); } },
    end(e?: Error) { if (!over) { over = true; error = e; wake(); } },
    async *all(): AsyncGenerator<T> {
      for (;;) {
        while (kept.length) yield kept.shift()!;
        if (over) { if (error) throw error; return; }
        await new Promise<void>((resolve) => { wake = resolve; });
      }
    },
  };
}

/** Claude Code, without its own tools, settings and servers: it can talk, and use what the host gives it. */
export const claudeCode = acp({ name: "claude-code", label: "Claude Code", mode: "default",
  meta: { claudeCode: { options: { tools: [], settingSources: [], strictMcpConfig: true, allowedTools: ["mcp__chat"] } } } });
/** Codex, without its own tools, settings and servers. helper/codex.mjs sees to that, and Codex keeps nothing of a chat there. */
export const codex = acp({ name: "codex", label: "Codex" });
