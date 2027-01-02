// A host where several people share their chats. The pass is only who it is: "team.ann", or "own.ann" for somebody with chats of their own.
import { serveChat } from "../src/server";
import { scripted } from "../demo/scripted";

const chat = serveChat({
  who(request) {
    const [, desk, id] = /^Bearer (\w+)\.(\w+)$/.exec(request.headers.get("authorization") ?? "") ?? [];
    return desk && id ? { id, name: id[0]!.toUpperCase() + id.slice(1), ...(desk !== "own" && { desk }) } : null;
  },
  agents: [scripted],
});
export class Chat extends chat.Chat {}
export class Desk extends chat.Desk {}
export class Note {}
/** To look at by hand, in one window for each: /?team.ann and /?team.ben */
const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Shared</title><script type="module" src="/chat/chat.js"></script><link rel="stylesheet" href="/chat/fonts.css">
<style>:root { color-scheme: light dark; } body { margin: 0; height: 100dvh; display: flex; background: light-dark(#fff, #1c1c1a); } main { flex: 1; }</style><main></main><script type="module">
await customElements.whenDefined("chat-box"); const pass = location.search.slice(1), box = document.createElement("chat-box"); box.setAttribute("src", "/chat"); box.pass = () => pass; document.body.append(box);</script>`;
export default { fetch: (request: Request, env: any) => (new URL(request.url).pathname === "/" ? new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } }) : chat.fetch(request, env)) };
