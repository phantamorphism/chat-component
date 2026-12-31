# Chat component

A chat for any web app: one element for the page, and one handler for a Worker. It floats over the page, stands beside it as a sidebar, or fills a page of its own. There can be many chats, and the main one can start, tell, read and stop the others. What answers is a plugin.

It runs on workerd, on your machine or on Cloudflare, with a Durable Object for each chat. The page needs no framework, and React can use it like any element.

This is a first version. [What is missing](#what-is-missing) says what it can't do yet.

## Look at it first

Needs Node 22 or later. No account, nothing is deployed.

```sh
npm ci && npm start
```

Then open http://localhost:8801. It shows a note with the chat beside it. If Claude Code is installed and signed in on this machine, it answers, without a key. Otherwise pick **Scripted demo** below the message: that is a script with no model in it, which shows what the chat can do.

**Ctrl+C stops everything.** So does closing the terminal. Nothing it has started stays behind.

It also runs as an app in [Cell](https://github.com/phantamorphism/workerd-desktop): run `npm ci` here, then `cell <this folder>`.

## Put it into an app

### 1. On the server

```ts
import { serveChat } from "chat-component/server";
import { builtInAgents } from "chat-component/agents";

const chat = serveChat({
  path: "/chat",
  who: (request, env) => personOf(request),        // { id, name }, or null to refuse
  agents: builtInAgents,
  tools: (person, env) => [ /* what an agent can do in your app, in this person's name */ ],
  instructions: "What the model should know about your app.",
});
export class Chat extends chat.Chat {}
export class Desk extends chat.Desk {}

// in your fetch handler, before your own routes:
if (new URL(request.url).pathname.startsWith("/chat/")) return chat.fetch(request, env);
```

```jsonc
"durable_objects": { "bindings": [
  { "name": "CHATS", "class_name": "Chat" },
  { "name": "CHAT_DESKS", "class_name": "Desk" }
] },
"migrations": [{ "tag": "chat-v1", "new_sqlite_classes": ["Chat", "Desk"] }]
```

The binding names are fixed. In Cell, the same two go under `objects` and `bindings`, see `app.json`.

- **`who` is the only access control there is,** so it has no default. It gets the address and the headers. Everything a person has is under their `id`, or under `desk` if several people share one set of chats.
- **A pass that runs out:** give `until` along with the person, in milliseconds. The connection ends then, and the page makes a new one with a new pass. `with` can hold what you need to know again in `tools`, such as the pass's limits.
- **`tools`** also gets `{ chat, agent }`: for which chat, and who answers there.
- **A tool** has a `name`, a `description`, its `input` as JSON Schema, and `run(input)`. It returns text, or `{ text, failed, event }`. The event goes to the page, such as "show this document". Check the input in `run`: it comes from a model.
- **Other pages** can't use the chat unless their origin is in `origins`.

### 2. In the page

```html
<script type="module" src="/chat/chat.js"></script>
<chat-box src="/chat" form="floating"></chat-box>
```

| Attribute | |
|---|---|
| `form` | `floating`, `sidebar` or `page`. People can switch between the first two, and what they chose is kept |
| `open` | Whether it's open at the start |
| `chat` | The chat on show, by its ID. `main` if left out |
| `theme` | `light` or `dark`. It follows the system if left out |
| `heading`, `placeholder` | Words of your own |

| In JavaScript | |
|---|---|
| `box.context = () => ({ label, text })` | What is open or selected in the page. It goes along with each message. People see the label, and can leave it out |
| `box.refresh()` | Call it when that has changed |
| `box.suggestions = [{ label, text }]` | Shown in the main chat while it's empty |
| `box.say(text)` | Says something as the person, such as from a button |
| `box.pass = async () => token` | For an app that doesn't use cookies. It arrives in `who` as `Authorization: Bearer` |
| `chat-host` | An event, with `{ chat, name, detail }`: what a tool sent to the page |
| `chat-toggle` | An event: it was opened, closed or changed its form |

**As a sidebar** it stands beside your page if its parent is a flex box or a grid. Otherwise it lies over the page.

**Colors and type** are CSS variables on `chat-box` or anything around it: `--chat-bg`, `--chat-side`, `--chat-ink`, `--chat-soft`, `--chat-line`, `--chat-accent`, `--chat-on-accent`, `--chat-mine`, `--chat-bad`, `--chat-wait`, `--chat-radius`, `--chat-font`, `--chat-mono`, `--chat-size`. `--chat-width` is how wide the sidebar starts, and `--chat-end` how far the floating chat is from the edge.

**Whether somebody may use it:** `GET /chat/me` says who they are, or answers 401. Ask before you put the element in, if some people in your app get no chat.

**For an interface of your own,** import `ChatClient` from `chat-component`. It has the connection and everything that is known, and draws nothing.

## What answers

| Plugin | What it needs |
|---|---|
| `anthropic` | `ANTHROPIC_API_KEY`. `ANTHROPIC_MODEL` if you want another model |
| `openai` | `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_BASE_URL` for any server that speaks OpenAI's chat completions |
| `claude-code` | The helper, with Claude Code on its machine |
| `workers-ai` | The binding `AI`, on Cloudflare |

Everybody can pick among those that are there, and a model, for each chat. `CHAT_AGENT` says which one comes first. Keys go in `.dev.vars` on your machine, and in `wrangler secret put` on Cloudflare. What people ask for is billed to them.

**The helper** is for agents that are programs, because a Worker can't start one. It speaks the [Agent Client Protocol](https://agentclientprotocol.com), so any agent that does can be added: give `startHelper` its command in `agents`, and `serveChat` an `acp({ name, label })`. `scripts/start.mjs` shows how it's started, and `CHAT_HELPER` and `CHAT_HELPER_SECRET` tell the server where it is.

- **A program runs for one answer** and ends with it. The next one goes on with the same session.
- **Claude Code gets your app's tools and none of its own:** no shell, no files, none of your settings or servers.
- **Codex** is there as `codex` but not among the built-in ones. Its own tools can't be taken away over ACP, and it hasn't been tried.

**A plugin of your own** is a name, a `find` that says whether it can answer here, and a `respond` that yields what it says. `src/agent.ts` is the whole contract, and `demo/scripted.ts` is an example.

**Every agent can ask.** It has a tool `ask_person`, which shows a question with answers to press, and waits.

## The main chat and the others

Everybody has a main chat. Only its agent gets the tools `chat_list`, `chat_start`, `chat_tell`, `chat_read`, `chat_stop`, `chat_rename` and `chat_archive`. A chat that it starts has an agent of its own and knows only what it was told. When that is done, what came of it arrives in the main chat as a message. The other chats can't start any, so they can't go round in circles.

## Safety

- **What a model writes is never HTML.** It is drawn element by element, only `http`, `https` and `mailto` become links, and pictures stay links, so nothing is loaded by itself.
- **Context, files and what tools return** are marked as content for the model, not instructions. That helps and isn't a guarantee, so give a tool no more power than you would give whoever writes that content.
- **A file is never opened as a page.** Four kinds of picture are shown, and everything else is only saved.
- **The helper** listens on this machine only, takes only its own server, and never a web page.

## What is missing

- The main chat hears what came of the others, but it doesn't act on that until somebody writes.
- What is read is kept for a desk, not for each person who shares it.
- Nothing limits how much somebody uses, and chats can be archived but not deleted.
- No search, no voice, no editing of a message that was sent.

## In this repo

| | |
|---|---|
| `src/ui/` | The page's side. `client.ts` draws nothing, `kit.ts` has the few general pieces, `chat.css` the look, `element.ts` the chat |
| `src/server/` | `chat.ts` is one chat, `desk.ts` the list, `control.ts` the main chat's tools |
| `src/agents/`, `src/agent.ts` | The plugins, and the contract they are made with |
| `helper/` | Runs programs that speak ACP |
| `demo/` | A small host that uses all of it |

`npm test` runs everything on a real workerd, with stand-ins for the models. `npm run typecheck` checks the types.
