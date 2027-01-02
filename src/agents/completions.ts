// A model that speaks OpenAI's chat completions. Many do: OpenRouter, servers on one's own machine, Workers AI. Where
// they differ, this takes what each of them sends.
import type { AgentEvent, Turn } from "../agent";
import { asText, attached, fresh, guessed, linesOf, MAX_ROUNDS, TOO_MANY, turns } from "./common";

/** Sends one request and returns its stream of events. Throws what the person should read. */
export type Send = (body: { model: string; stream: true; stream_options?: object; messages: unknown[]; tools?: unknown[] }, signal: AbortSignal) => Promise<ReadableStream<Uint8Array>>;
interface Call { id: string; name: string; input: string; /** What some models need to get back, such as a signature of their thoughts. */ more: Record<string, unknown> }

export async function* completions(label: string, model: string, send: Send, turn: Turn): AsyncGenerator<AgentEvent> {
  const { signal } = turn;
  const tools = turn.tools.map(({ name, description, input }) => ({ type: "function", function: { name, description, parameters: input } }));
  const messages = await conversation(turn);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let text = "", reasoning = "", why: string | null = null, over = false, usage: any = null, came = false;
    const details: unknown[] = [], calls: Call[] = [];
    try {
      const stream = await send({ model, stream: true, messages, ...(tools.length && { tools }) }, signal);
      came = true;
      for await (const line of linesOf(stream)) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") { over = true; break; }
        let m: any;
        try { m = JSON.parse(data); } catch { continue; }
        if (m.usage && typeof m.usage === "object") usage = m.usage; // of the whole request, and the last one counts
        if (m.error) throw new Error(`${label} has a problem: ${String(m.error.message ?? m.error).slice(0, 300)}`);
        const choice = m.choices?.[0], delta = choice?.delta ?? (typeof m.response === "string" || m.tool_calls ? { content: m.response, tool_calls: m.tool_calls } : {});
        if (typeof delta.content === "string" && delta.content) { text += delta.content; yield { type: "text", text: delta.content }; }
        if (typeof delta.reasoning_content === "string") reasoning += delta.reasoning_content;
        if (Array.isArray(delta.reasoning_details)) details.push(...delta.reasoning_details);
        for (const part of delta.tool_calls ?? []) {
          const { index, id, type: _type, function: f = part, ...more } = part;
          // A part belongs to the call with its number. Some servers send whole calls and no numbers.
          const at = Number.isInteger(index) ? index : id || f.name ? calls.length : calls.length - 1;
          const call = calls[at] ??= { id: id || `call_${crypto.randomUUID().slice(0, 12)}`, name: "", input: "", more: "function" in part ? more : {} };
          if (f.name && !call.name) call.name = f.name;
          if (f.arguments !== undefined && f.arguments !== null) call.input += typeof f.arguments === "string" ? f.arguments : JSON.stringify(f.arguments);
        }
        if (choice?.finish_reason) why = choice.finish_reason;
      }
    } catch (e) {
      if (came) yield used(model, usage, messages, text + reasoning);
      if (signal.aborted) return;
      throw e;
    }
    yield used(model, usage, messages, text + reasoning + calls.map((c) => c?.input ?? "").join(""));
    if (signal.aborted) return;
    // A call that was cut off may still look whole, so nothing is run unless the answer came to its end.
    if (why === "length") throw new Error("The answer got too long. Ask for it in smaller parts.");
    if (why === "content_filter") throw new Error(`${label} declined to answer this.`);
    if (!why && !over) throw new Error(`${label} stopped in the middle of its answer. Try again.`);
    const made = calls.filter((c) => c?.name);
    if (!made.length) return;

    messages.push({ role: "assistant", content: text || null, ...(reasoning && { reasoning_content: reasoning }), ...(details.length && { reasoning_details: details }),
      tool_calls: made.map((c) => ({ ...c.more, id: c.id, type: "function", function: { name: c.name, arguments: c.input || "{}" } })) });
    for (const { id, name, input } of made) {
      if (signal.aborted) return;
      let read: unknown;
      try { read = JSON.parse(input || "{}"); } catch { messages.push({ role: "tool", tool_call_id: id, content: "The arguments were not JSON. Nothing was done." }); continue; }
      const result = await turn.call(name, read);
      messages.push({ role: "tool", tool_call_id: id, content: result.failed ? `Error: ${result.text}` : result.text || "Done." });
    }
    if (text) yield { type: "text", text: "\n\n" }; // what comes next is another paragraph
  }
  throw new Error(TOO_MANY);
}

/** What a request has used. A server that doesn't say it, or had no time to because of Stop, gets a guess. Most count what came from the cache among the rest. */
function used(model: string, said: any, messages: unknown[], wrote: string): AgentEvent {
  const n = (v: unknown) => (typeof v === "number" && v > 0 ? v : 0), more = said?.prompt_tokens_details ?? {}, cached = n(more.cached_tokens), stored = n(more.cache_write_tokens);
  const read = said ? n(said.prompt_tokens) : guessed(JSON.stringify(messages, (key, value) => (key === "image_url" ? undefined : value)).length);
  return { type: "used", model, cached, stored, input: Math.max(0, read - cached - stored), output: Math.max(n(said?.completion_tokens), said?.completion_tokens === undefined ? guessed(wrote.length) : 0), ...(typeof said?.cost === "number" && { cost: said.cost }) };
}

async function conversation(turn: Turn): Promise<unknown[]> {
  const now = new Set(fresh(turn.messages)), all: unknown[] = [{ role: "system", content: turn.instructions }];
  for (const { role, content, messages } of turns(turn.messages)) {
    const files = role === "user" && messages.some((m) => now.has(m)) ? await attached(turn, messages) : [];
    const text = [...files.flatMap((f) => (f.kind === "text" ? asText(f) : [])), content || "(no text)"].join("\n\n");
    const images = files.flatMap((f) => (f.kind === "image" ? [{ type: "image_url", image_url: { url: `data:${f.mime};base64,${f.data}` } }] : []));
    all.push({ role, content: images.length ? [{ type: "text", text }, ...images] : text });
  }
  return all;
}
