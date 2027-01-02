// The server side: hand it to a Worker, under any path. See README.md.
import type { Agent, Tool, Used } from "../agent";
import { checked } from "../limits";
import type { Limit, Person } from "../protocol";
import ui, { fonts } from "../ui.gen";
import { ChatObject } from "./chat";
import type { About, ChatEnv, Setup } from "./chat";
import { DeskObject, MAIN } from "./desk";

export type * from "../agent";
export type * from "../protocol";
export type { About, ChatEnv } from "./chat";

export interface ServeOptions<E = any> {
  /** Where it is, such as "/chat". */
  path?: string;
  /** Who asks, or null to refuse. The chat has no sign-in of its own, so there is no default. A pass that the page gives comes as `Authorization: Bearer`. */
  who(request: Request, env: E): Promise<Person | null> | Person | null;
  /** What can answer, in the order in which they are asked whether they can. */
  agents: Agent[];
  /** What whoever answers can do in the host, in the name of this person. Asked anew for each answer. */
  tools?(person: Person, env: E, about: About): Tool[] | Promise<Tool[]>;
  /** What the model should know about the host. */
  instructions?: string | ((person: Person, env: E) => string);
  /**
   * Whether the main chat goes on by itself when another chat is done. People can switch it off for themselves. `false`:
   * it never does, and there is no switch. Numbers say how far it goes until somebody writes in it again: how many
   * answers, and how often it gives other chats something to do in them. 5 and 10 if left out.
   */
  acts?: boolean | { answers?: number; tasks?: number };
  /**
   * How much somebody may use, such as `{ per: "day", answers: 50, cost: 2 }`, or several of these. Asked anew for each
   * answer, so a change counts at once. Without it everything is counted and shown, and nothing is limited.
   */
  limits?: Limit | Limit[] | null | ((person: Person, env: E) => Limit | Limit[] | null | undefined | Promise<Limit | Limit[] | null | undefined>);
  /** What this has cost, in dollars, for agents that don't say it themselves. undefined: there is no price for it. Then an answer ends there if money is limited. */
  price?(used: Used & { agent: string }, env: E): number | undefined;
  /** Origins of other pages that may use it. Its own always may. */
  origins?: string[];
}
export interface Served {
  fetch(request: Request, env: ChatEnv): Promise<Response>;
  /** Export a class made from each, bound as CHATS and CHAT_DESKS. */
  Chat: new (ctx: DurableObjectState, env: any) => ChatObject & { setup: any };
  Desk: new (ctx: DurableObjectState, env: any) => DeskObject & { setup: any };
}

const refuse = (status: number, text: string) => Response.json({ text }, { status });

export function serveChat(options: ServeOptions): Served {
  const { path = "/chat", who, agents, origins = [] } = options;
  const { answers = 5, tasks = 10 } = typeof options.acts === "object" ? options.acts : {};
  const setup: Setup = {
    acts: options.acts === false || !(answers > 0) ? null : { answers, tasks },
    agents, tools: options.tools ?? (() => []),
    instructions: (person, env) => (typeof options.instructions === "function" ? options.instructions(person, env) : options.instructions ?? ""),
    limits: async (person, env) => checked(typeof options.limits === "function" ? await options.limits(person, env) : options.limits),
    price: options.price?.bind(options) ?? null,
  };
  if (typeof options.limits !== "function") checked(options.limits); // so that a mistake shows when the app starts
  class Chat extends ChatObject { setup = setup; }
  class Desk extends DeskObject { setup = setup; }

  return {
    Chat, Desk,
    async fetch(request, env) {
      const url = new URL(request.url);
      if (!url.pathname.startsWith(`${path}/`)) return refuse(404, "There is nothing here.");
      const [what, chat, file, ...more] = url.pathname.slice(path.length + 1).split("/");
      // The script is the same for everybody, and other pages load it before anybody has signed in.
      if (what === "chat.js" && !chat) return new Response(ui, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" } });

      if (what === "fonts.css" && !chat) return new Response(fonts, { headers: { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=86400", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" } });

      // Any page can open a WebSocket to any address, with the cookies for that address. The browser says which page it was.
      const origin = request.headers.get("origin"), theirs = origin !== null && origin !== url.origin;
      if (theirs && !origins.includes(origin)) return refuse(403, "This page may not use the chat.");
      const cors = (response: Response) => {
        if (!theirs) return response;
        const headers = new Headers(response.headers);
        for (const [name, value] of Object.entries({ "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST", vary: "origin" })) headers.set(name, value);
        return new Response(response.body, { status: response.status, headers });
      };
      if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));

      const live = request.headers.get("upgrade")?.toLowerCase() === "websocket", headers = new Headers(request.headers);
      // A browser can't put a header on a WebSocket, so the pass comes as one of its protocols.
      const pass = live && /(?:^|,\s*)pass\.([\w.~+/=-]+)/.exec(headers.get("sec-websocket-protocol") ?? "")?.[1];
      if (pass) headers.set("authorization", `Bearer ${pass}`);
      // Only the address and the headers: a body can be read once, and the chat needs it.
      const person = await who(new Request(request.url, { headers }), env);
      if (!person) return cors(refuse(401, "Nobody is signed in."));
      const desk = person.desk ?? `person:${person.id}`;
      if (desk.includes("/")) throw new Error("A desk's name can't have a slash in it.");
      headers.set("x-chat-person", encodeURIComponent(JSON.stringify({ ...person, desk })));

      // For a page that wants to know whether there is a chat for this person, before it shows one.
      if (what === "me" && !chat && !live && request.method === "GET") return cors(Response.json({ id: person.id, name: person.name }, { headers: { "cache-control": "no-store" } }));
      if (what === "live" && live && more.length === 0 && !file) {
        const at = env.CHAT_DESKS.getByName(desk);
        if (!chat || chat === MAIN) await at.open(desk);
        if (chat) return env.CHATS.getByName(`${desk}/${chat}`).fetch(new Request(request, { headers }));
        return at.fetch(new Request(request, { headers }));
      }
      if (what === "files" && chat && !live && more.length === 0 && (request.method === "GET" ? !!file : request.method === "POST" && !file)) {
        return cors(await env.CHATS.getByName(`${desk}/${chat}`).fetch(new Request(request, { headers })));
      }
      return cors(refuse(404, "There is nothing here."));
    },
  };
}
