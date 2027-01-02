// Claude over Anthropic's API, with a key.
import Anthropic from "@anthropic-ai/sdk";
import type { Agent, AgentEvent, Turn } from "../agent";
import { asText, attached, fresh, guessed, MAX_ROUNDS, setting, TOO_MANY, turns } from "./common";

type Beta = Anthropic.Beta.Messages.BetaMessage;
type Block = Anthropic.Beta.Messages.BetaContentBlockParam;
type Message = Anthropic.Beta.Messages.BetaMessageParam;

const MODEL = "claude-opus-5-6";

export const anthropic: Agent = {
  name: "anthropic",
  needs: "For Claude over its API, set ANTHROPIC_API_KEY.",
  find(env) {
    const apiKey = setting(env, "ANTHROPIC_API_KEY");
    if (!apiKey) return null;
    const client = new Anthropic({ apiKey, baseURL: setting(env, "ANTHROPIC_BASE_URL") });
    const own = setting(env, "ANTHROPIC_MODEL") ?? MODEL;
    return {
      label: "Claude",
      async models() {
        try { return (await client.models.list({ limit: 100 })).data.map((m) => ({ id: m.id, name: m.display_name })); } catch (e) { throw explained(e); }
      },
      respond: (turn) => respond(client, turn.model ?? own, turn),
    };
  },
};

async function* respond(client: Anthropic, model: string, turn: Turn): AsyncGenerator<AgentEvent> {
  const { signal } = turn, now = new Set(fresh(turn.messages));
  const tools = turn.tools.map(({ name, description, input }) => ({ name, description, input_schema: input as Anthropic.Beta.Messages.BetaTool.InputSchema }));
  const messages: Message[] = [];
  for (const { role, content, messages: said } of turns(turn.messages)) {
    // Files go along with the message they came with. Older ones are only named, because they would be paid for each time.
    const files: Block[] = role === "user" && said.some((m) => now.has(m)) ? (await attached(turn, said)).flatMap((f): Block[] =>
      f.kind === "image" ? [{ type: "image", source: { type: "base64", media_type: f.mime as "image/png", data: f.data } }]
      : f.kind === "pdf" ? [{ type: "document", title: f.name, source: { type: "base64", media_type: "application/pdf", data: f.data } }]
      : f.kind === "text" ? [{ type: "text", text: asText(f) }] : []) : [];
    messages.push({ role, content: [...files, { type: "text", text: content || "(no text)" }] });
  }
  /** The request that is going on: what the API said of it at its beginning, and how much has come since. */
  let begun: Beta | null = null, letters = 0;
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const stream = client.beta.messages.stream({
        model, max_tokens: 64_000, system: turn.instructions, messages, ...(tools.length && { tools }), cache_control: { type: "ephemeral" },
        // When this model declines something that another one would do, the API lets that one answer.
        ...(model === MODEL && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
      }, { signal });
      let spoke = false;
      for await (const event of stream) {
        if (event.type === "message_start") { begun = event.message; letters = 0; }
        if (event.type === "content_block_delta") letters += lettersOf(event.delta);
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") { spoke = true; yield { type: "text", text: event.delta.text }; }
      }
      const message = await stream.finalMessage(), { said, calls } = parts(message);
      begun = null;
      yield* used(message);
      if (message.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: said }); continue; }
      if (message.stop_reason === "refusal") throw new Error("Claude declined to answer this.");
      if (message.stop_reason === "max_tokens") throw new Error("The answer got too long. Ask for it in smaller parts.");
      if (message.stop_reason !== "tool_use") {
        if (message.stop_reason !== "end_turn" && message.stop_reason !== "stop_sequence") throw new Error(`Claude stopped early (${message.stop_reason}).`);
        return;
      }
      messages.push({ role: "assistant", content: said });
      const results: Block[] = [];
      for (const { id, name, input } of calls) {
        if (signal.aborted) return;
        const { text, failed } = await turn.call(name, input);
        results.push({ type: "tool_result", tool_use_id: id, content: text || "Done.", is_error: failed });
      }
      messages.push({ role: "user", content: results });
      if (spoke) yield { type: "text", text: "\n\n" }; // what comes next is another paragraph
    }
    throw new Error(TOO_MANY);
  } catch (e) {
    if (begun) yield* used({ ...begun, usage: { ...begun.usage, output_tokens: Math.max(begun.usage.output_tokens, guessed(letters)) } });
    if (signal.aborted) return;
    throw explained(e);
  }
}
const lettersOf = (delta: object): number => Object.values(delta).reduce((n: number, v) => n + (typeof v === "string" ? v.length : 0), 0);

/** What a request has used. If more than one model had a part in it, each says it for itself. */
function* used({ model, usage }: Beta): Generator<AgentEvent> {
  for (const u of usage.iterations?.length ? usage.iterations : [usage]) yield { type: "used", input: u.input_tokens, output: u.output_tokens, cached: u.cache_read_input_tokens ?? 0, stored: u.cache_creation_input_tokens ?? 0, model: "model" in u && typeof u.model === "string" ? u.model : model };
}

/** What Claude said, as it goes back to it, and the tools it calls. After a fallback, what the first model had begun doesn't count any more, except for its words. */
function parts({ content }: Beta): { said: Beta["content"]; calls: Anthropic.Beta.Messages.BetaToolUseBlock[] } {
  const from = content.findLastIndex((b) => b.type === "fallback");
  const said = content.filter((b, i) => i >= from || b.type === "text" || b.type === "fallback");
  return { said, calls: said.filter((b) => b.type === "tool_use") };
}

/** The person can do something about some errors, so those are said in words. */
function explained(e: unknown): Error {
  if (e instanceof Anthropic.AuthenticationError) return new Error("Anthropic doesn't accept the API key. Check ANTHROPIC_API_KEY.");
  if (e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.NotFoundError) return new Error(`This API key can't use the model: ${e.message}`);
  if (e instanceof Anthropic.RateLimitError) return new Error("The API key has reached its limit for now. Try again in a moment.");
  if (e instanceof Anthropic.APIConnectionError) return new Error("Claude can't be reached. Try again in a moment.");
  if (e instanceof Anthropic.InternalServerError) return new Error("Claude has a problem at the moment. Try again in a moment.");
  return e instanceof Error ? e : new Error(String(e));
}
