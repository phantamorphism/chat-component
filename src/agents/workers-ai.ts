// Cloudflare's Workers AI. It needs no key, only the binding: "ai": { "binding": "AI" } in wrangler.jsonc.
import type { Agent } from "../agent";
import { setting } from "./common";
import { completions } from "./completions";

/** Calls tools, and is one of the cheap ones, because nobody has picked it. */
const MODEL = "@cf/zai-org/glm-4.7-flash";
interface AI { run(model: string, input: object, options?: object): Promise<unknown> }

export const workersAI: Agent = {
  name: "workers-ai",
  needs: "For Workers AI, add the binding AI in wrangler.jsonc.",
  find(env) {
    const ai = env.AI as AI | undefined;
    if (typeof ai?.run !== "function") return null;
    const own = setting(env, "WORKERS_AI_MODEL") ?? MODEL;
    return { label: "Workers AI", respond: (turn) => completions("Workers AI", turn.model ?? own, async ({ model, ...input }, signal) => {
      let answer: unknown;
      try { answer = await ai.run(model, input, { signal }); } catch (e) { if (signal.aborted) throw e; throw new Error(`Workers AI refused the request for ${model}: ${String((e as Error)?.message ?? e).slice(0, 300)}`); }
      if (answer instanceof ReadableStream) return answer;
      // A model that can't stream gives its whole answer at once.
      return new Response(`data: ${JSON.stringify(whole(answer))}\n\ndata: [DONE]\n\n`).body!;
    }, turn) };
  },
};
const whole = (answer: any) => (answer?.choices?.[0]?.message ? { choices: [{ delta: answer.choices[0].message, finish_reason: answer.choices[0].finish_reason }], usage: answer.usage } : answer);
