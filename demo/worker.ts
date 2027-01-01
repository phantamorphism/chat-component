// A small host: a note that people and agents write in, with the chat beside it. It shows all that a host has to do.
import { DurableObject } from "cloudflare:workers";
import app from "../app.json";
import { builtInAgents } from "../src/agents";
import { serveChat } from "../src/server";
import type { ChatEnv, Tool } from "../src/server";
import page from "./page.html";
import { scripted } from "./scripted";

interface Env extends ChatEnv { NOTES: DurableObjectNamespace<Note> }
const ME = { id: "me", name: "Me" };
/**
 * The demo has no sign-in, so only this machine may use it. A page elsewhere can give its own domain this address, but not
 * these names. In a browser Cell gives each app a name of its own, <id>.<the core's name>.cell.localhost, and only this app's is taken.
 */
const IN_CELL = new RegExp(`^${app.id.replaceAll(".", "\\.")}\\.[a-z0-9-]+\\.cell\\.localhost$`);
const here = (request: Request) => { const { hostname } = new URL(request.url); return ["localhost", "127.0.0.1"].includes(hostname) || IN_CELL.test(hostname); };

const chat = serveChat({
  path: "/chat",
  who: (request) => (here(request) ? ME : null),
  agents: [...builtInAgents, scripted],
  instructions: "The page around this chat shows one note, which the person writes in too. Its text comes along as context. note_write changes it, and they see that at once.",
  tools: (_person, env: Env): Tool[] => [
    { name: "note_read", description: "The note's text as it is now.", input: { type: "object", properties: {} }, title: "Reading the note", reads: true, run: () => env.NOTES.getByName("note").text() },
    { name: "note_write", description: "Puts a new text in the place of the whole note. Read it first if it may have changed.", input: { type: "object", required: ["text"], properties: { text: { type: "string" } } }, title: "Writing the note",
      run: async ({ text }) => { if (typeof text !== "string") throw new Error("text: this has to be a text"); await env.NOTES.getByName("note").write(text); return { text: "Written.", event: { name: "note-changed" } }; } },
  ],
});
export class Chat extends chat.Chat {}
export class Desk extends chat.Desk {}

export class Note extends DurableObject {
  text(): string { return this.ctx.storage.kv.get<string>("text") ?? "Launch, 14 March\n\n- Ask Priya about the venue\n- Find out what printing 200 programmes costs\n- Write the invitation\n"; }
  write(text: string): void { this.ctx.storage.kv.put("text", text.slice(0, 100_000)); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/chat/")) return chat.fetch(request, env);
    if (!here(request)) return new Response("The demo is only for this machine.", { status: 403 });
    if (url.pathname === "/note") {
      const note = env.NOTES.getByName("note");
      if (request.method === "PUT") {
        if (request.headers.get("origin") !== url.origin) return new Response(null, { status: 403 });
        await note.write(await request.text());
      }
      return new Response(await note.text(), { headers: { "cache-control": "no-store" } });
    }
    if (url.pathname === "/") return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("There is nothing here.", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
