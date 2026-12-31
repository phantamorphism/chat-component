// A host that doesn't want the main chat to go on by itself.
import { serveChat } from "../src/server";
import { scripted } from "../demo/scripted";

const chat = serveChat({ who: () => ({ id: "me", name: "Me" }), agents: [scripted], acts: false });
export class Chat extends chat.Chat {}
export class Desk extends chat.Desk {}
export class Note {}
export default { fetch: (request: Request, env: any) => (new URL(request.url).pathname === "/" ? new Response("ok") : chat.fetch(request, env)) };
