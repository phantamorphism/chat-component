// A host with limits, which a test can change while it runs. Who somebody is, and whose use it counts as, is in the pass: ann, or ann.team.
import { env } from "cloudflare:workers";
import { serveChat } from "../src/server";
import type { Limit } from "../src/server";
import { anthropic } from "../src/agents";
import { scripted } from "../demo/scripted";

const given = env as unknown as { LIMITS?: string; NO_PRICE?: string };
let limits: Limit[] = JSON.parse(given.LIMITS ?? "[]");
const chat = serveChat({
  who(request) { const [, id, account] = /^Bearer (\w+)(?:\.(\w+))?$/.exec(request.headers.get("authorization") ?? "") ?? []; return id ? { id, name: id, ...(account && { account }) } : null; },
  agents: [anthropic, { ...scripted, find: () => ({ label: "Silent", async *respond() { yield "twelve chars"; } }) }],
  tools: () => [{ name: "look", description: "Looks", input: { type: "object" }, reads: true, run: () => "Seen." }],
  limits: () => limits,
  ...(!given.NO_PRICE && { price: ({ model, input, output }: { model?: string; input: number; output: number }) => (model === "claude-new" ? undefined : (input + 2 * output) / 1000) }),
});
export class Chat extends chat.Chat {}
export class Desk extends chat.Desk {}
export class Note {}
export default { fetch: async (request: Request, env: any) => {
  const { pathname } = new URL(request.url);
  if (pathname === "/limits") limits = await request.json();
  return ["/", "/limits"].includes(pathname) ? new Response("ok") : chat.fetch(request, env);
} };
