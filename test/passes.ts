// A host whose people have a pass that runs out. The pass is only the time when it does, and the tools hear of it again.
import { serveChat } from "../src/server";
import { scripted } from "../demo/scripted";

const over: string[] = [];
const chat = serveChat({
  who(request) { const until = Number(/^Bearer (\d+)$/.exec(request.headers.get("authorization") ?? "")?.[1]); return until > Date.now() ? { id: "me", name: "Me", until, with: { limit: until } } : null; },
  agents: [scripted],
  tools(person, _env, about) { const what = `${about.chat.id} ${about.agent} ${(person.with as { limit: number }).limit === person.until}`; about.over.addEventListener("abort", () => over.push(what)); return []; },
});
export class Chat extends chat.Chat {}
export class Desk extends chat.Desk {}
export class Note {}
export default { fetch: async (request: Request, env: any) => { const { pathname } = new URL(request.url); return pathname === "/" ? new Response("ok") : pathname === "/over" ? Response.json(over) : chat.fetch(request, env); } };
