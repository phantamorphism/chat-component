// Any address that speaks OpenAI's chat completions: OpenAI, OpenRouter, a server on this machine.
import type { Agent } from "../agent";
import { setting } from "./common";
import { completions } from "./completions";

const OPENAI = "https://api.openai.com/v1", OPENROUTER = "https://openrouter.ai/api/v1";

export const openai: Agent = {
  name: "openai",
  needs: "For OpenAI, OpenRouter or a server that speaks like OpenAI, set OPENAI_API_KEY, OPENROUTER_API_KEY or OPENAI_BASE_URL.",
  find(env) {
    const own = setting(env, "OPENAI_API_KEY"), router = setting(env, "OPENROUTER_API_KEY"), address = setting(env, "OPENAI_BASE_URL");
    if (!own && !router && !address) return null;
    const base = (address ?? (own ? OPENAI : OPENROUTER)).replace(/\/+$/, "");
    const key = base.startsWith("https://openrouter.ai/") ? router ?? own : own ?? router;
    const label = base === OPENAI ? "OpenAI" : base === OPENROUTER ? "OpenRouter" : hostOf(base);
    const fallback = setting(env, "OPENAI_MODEL") ?? (base === OPENROUTER ? "openrouter/auto" : null);
    const ask = async (path: string, model: string, signal?: AbortSignal, body?: object) => {
      let response: Response;
      try { response = await fetch(`${base}${path}`, { headers: { "content-type": "application/json", ...(key && { authorization: `Bearer ${key}` }) }, signal, ...(body && { method: "POST", body: JSON.stringify(body) }) }); } catch (e) { if (signal?.aborted) throw e; throw new Error(`${label} can't be reached. Try again in a moment.`); }
      if (response.ok && response.body) return response;
      throw new Error(explained(label, model, response.status, await response.text().catch(() => ""), key));
    };
    return {
      label,
      costs: base === OPENROUTER,
      async models() {
        const { data = [] } = await (await ask("/models", "the list of models", AbortSignal.timeout(10_000))).json<{ data?: { id: string; name?: string }[] }>();
        return data.map(({ id, name }) => ({ id, name: name ?? id })).sort((a, b) => a.name.localeCompare(b.name));
      },
      async *respond(turn) {
        const model = turn.model ?? fallback;
        // Which models there are changes all the time and depends on the address, so guessing one would only fail later.
        if (!model) throw new Error(`Pick a model for ${label} below, or set OPENAI_MODEL.`);
        yield* completions(label, model, async (body, signal) => {
          const go = (body: object) => ask("/chat/completions", model, signal, body).then((r) => r.body!);
          // They only say what it has used when they are asked to. A few servers don't know that question and refuse it.
          try { return await go({ ...body, stream_options: { include_usage: true } }); } catch (e) { if (/stream_options|include_usage/.test(said(e))) return await go(body); throw e; }
        }, turn);
      },
    };
  },
};

const said = (e: unknown) => String((e as Error)?.message ?? e);
const hostOf = (base: string) => { try { return new URL(base).host; } catch { return "The model"; } };

/** The person can do something about some errors, so those are said in words. Never with the key, which some servers repeat. */
function explained(label: string, model: string, status: number, body: string, key?: string): string {
  if (status === 401) return key ? `${label} doesn't accept the API key.` : `${label} asks for an API key. Set OPENAI_API_KEY.`;
  if (status === 429) return `${label} has reached a limit. Try again in a moment.`;
  if (status >= 500) return `${label} has a problem at the moment. Try again in a moment.`;
  let said = body;
  try { const m = JSON.parse(body); said = m.error?.message ?? m.message ?? m.error ?? body; } catch { /* then as it is */ }
  said = String(said).slice(0, 300);
  return `${label} refused the request for ${model} (${status}): ${key ? said.replaceAll(key, "…") : said}`;
}
