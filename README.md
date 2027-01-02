# Chat component

A chat for any web app: one element for the page, and one handler for a Worker. It floats over the page, stands beside it as a sidebar, or fills a page of its own. There can be many chats, and the main one can start, tell, read and stop the others. What answers is a plugin.

It runs on workerd, on your machine or on Cloudflare, with a Durable Object for each chat. The page needs no framework, and React can use it like any element.

This is a first version. [What is missing](#what-is-missing) says what it can't do yet.

## Look at it first

Needs Node 22 or later. No account, nothing is deployed.

```sh
npm ci && npm start
```

Then open http://localhost:8801. It shows a note with the chat beside it. If Claude Code or Codex is installed and signed in on this machine, it answers, without a key. Otherwise pick **Scripted demo** below the message: that is a script with no model in it, which shows what the chat can do. Move the mouse over a line of the note to [change it in place](#changing-something-in-place), or press Ctrl+K (⌘K on a Mac).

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
- **`tools`** also gets `{ chat, agent, over }`: for which chat, who answers there, and a signal that aborts when that answer is over.
- **A tool** has a `name`, a `description`, its `input` as JSON Schema, and `run(input)`. Give it `reads: true` if it changes nothing. It returns text, or `{ text, failed, event }`. The event goes to the page, such as "show this document". Check the input in `run`: it comes from a model.
- **`acts: false`** keeps the main chat from going on by itself, see [below](#when-another-chat-is-done). `acts: { answers, tasks }` changes how far it goes.
- **`limits`** says how much somebody may use, see [below](#how-much-is-used-and-limits). Without it nothing is limited.
- **`speech`** is what turns speech into words, if the browser isn't to do it. See [Speaking and listening](#speaking-and-listening).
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
| `voice` | `off` leaves out the microphone and reading aloud. Both are there if it's left out |

| In JavaScript | |
|---|---|
| `box.context = () => ({ label, text })` | What is open or selected in the page. It goes along with each message. People see the label, and can leave it out |
| `box.refresh()` | Call it when that has changed |
| `box.things = () => [{ id, label, text, at }]` | What in the page can be pointed at and changed in place. See [Changing something in place](#changing-something-in-place) |
| `box.point(id)` | Starts to point, such as from a key of your own. Without an `id`, at what has the keyboard |
| `box.moved()` | Call it when the things are somewhere else and the page can't tell, such as after scrolling in a frame |
| `box.suggestions = [{ label, text }]` | Shown in the main chat while it's empty |
| `box.say(text)` | Says something as the person, such as from a button |
| `box.pass = async () => token` | For an app that doesn't use cookies. It arrives in `who` as `Authorization: Bearer` |
| `chat-host` | An event, with `{ chat, name, detail }`: what a tool sent to the page |
| `chat-toggle` | An event: it was opened, closed or changed its form |

**As a sidebar** it stands beside your page if its parent is a flex box or a grid. Otherwise it lies over the page.

**The look** is that of [Palette](https://github.com/phantamorphism/palette), which is in `chat.js`, so your page needs nothing for it.

- **Another look:** set Palette's tokens on `chat-box` or anything around it, such as `--ui-accent` or `--ui-round`. Palette's `dist/llms.txt` lists them. If your page uses Palette itself, the chat takes over its look, and two copies on one page don't get in each other's way.
- **Its letters,** Geist, have to come from the page: `<link rel="stylesheet" href="/chat/fonts.css">`. Without that line the system's letters stand in. A content policy has to allow `font-src data:` for it.
- **Where it is:** `--chat-width` is how wide the sidebar starts, and `--chat-end` how far the floating chat is from the edge.

**Whether somebody may use it:** `GET /chat/me` says who they are, or answers 401. Ask before you put the element in, if some people in your app get no chat.

**For an interface of your own,** import `ChatClient` from `chat-component`. It has the connection and everything that is known, and draws nothing.

## What answers

| Plugin | What it needs |
|---|---|
| `anthropic` | `ANTHROPIC_API_KEY`. `ANTHROPIC_MODEL` if you want another model |
| `openai` | `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_BASE_URL` for any server that speaks OpenAI's chat completions |
| `claude-code` | The helper, with Claude Code on its machine |
| `codex` | The helper, with Codex 0.179 or later on its machine |
| `workers-ai` | The binding `AI`, on Cloudflare |

Everybody can pick among those that are there, and a model, for each chat. `CHAT_AGENT` says which one comes first. Keys go in `.dev.vars` on your machine, and in `wrangler secret put` on Cloudflare. What people ask for is billed to them.

**The helper** is for agents that are programs, because a Worker can't start one. It speaks the [Agent Client Protocol](https://agentclientprotocol.com), so any agent that does can be added: give `startHelper` its command in `agents`, and `serveChat` an `acp({ name, label })`. `scripts/start.mjs` shows how it's started, and `CHAT_HELPER` and `CHAT_HELPER_SECRET` tell the server where it is.

- **A program runs for one answer** and ends with it. With Claude Code, the next one goes on with the same session.
- **Claude Code gets your app's tools and none of its own:** no shell, no files, none of your settings or servers.
- **Codex gets your app's tools and none of its own either,** and uses the sign-in and the model that it has there. See [below](#codex).

### Codex

Codex can start in a way that leaves out all it has of its own, `isolatedDynamicTools`: no shell, no patches, no files, no web search, no other agents, and none of your servers, hooks, skills and `AGENTS.md`. The model isn't told of them, and a call of one is refused. Codex says whether it started like that, and if it doesn't, it gets no message. That needs version 0.179 or later, and its makers call this part experimental, so a later Codex may stop answering here until this is brought up to date. Should it ever use a tool of its own all the same, the answer is stopped and says so.

- **It keeps nothing of a chat.** It only does this for a session that it doesn't write down. So every answer starts a new one, which hears what was said before. There is no transcript, and nothing to delete.
- **What it no longer has in the next answer:** files and pictures from earlier messages, which it only sees the names of, and what tools returned. It can call a tool again. Claude over the API is the same in this.
- **PDFs** don't go to it, only their names. Pictures and text files do.
- **The rest is as with Claude Code:** the models to pick from, answers as they are written, steps, questions, Stop, and the main chat with its others.

`helper/codex.mjs` does this. It speaks Codex's app server on one side and ACP on the other, and lets nothing else of that server through.

**A plugin of your own** is a name, a `find` that says whether it can answer here, and a `respond` that yields what it says. If it keeps something of a chat elsewhere, `forget` deletes that when the chat is deleted. If it remembers what was said by itself, it has to compare that with `turn.messages`, because messages can be edited. With a `used` event after each request it says how much that was. If it never does, its tokens are guessed. `src/agent.ts` is the whole contract, and `demo/scripted.ts` is an example.

**Every agent can ask.** It has a tool `ask_person`, which shows a question with answers to press, and waits.

## How much is used, and limits

Three things are counted for each person, over all their chats together. The page shows them under the list of chats.

- **Answers:** every one that has begun, also by the main chat on its own or in a chat that it started. One that fails before anything came of it isn't counted.
- **Tokens:** what models have read and written, as the agent reports it after each request. What a model reads from its cache isn't counted, because it costs little and is nearly all of it in a long chat.
- **Money:** in dollars, where it's known. OpenRouter says what it took. For others the host gives `price`. Claude Code's own figure isn't used, because it's for its whole session, and nobody pays it with a subscription.

**Nothing is limited until the host sets something.** How much is right depends on who pays, so there is no number to start with:

```ts
serveChat({
  // …
  limits: [{ per: "day", answers: 100, cost: 2 }, { per: "month", cost: 20 }],
  price: ({ agent, model, input, cached = 0, stored = 0, output }) => (input * 5 + stored * 6.25 + cached * 0.5 + output * 25) / 1e6, // your model's prices
});
```

- **`limits`** can also be a function of the person and the bindings, for different people or a setting. It's asked anew for each answer, so a change counts at once. `per` is `hour`, `day` or `month`, and each of them begins by UTC.
- **For a budget that several people share,** give the same `account` with each of them in `who`. It doesn't matter whether they share their chats too.
- **With a limit on money,** an agent that doesn't say what it costs needs a `price`. Without one it doesn't answer, and if `price` has none for a model, the answer ends after its first request. So a limit never quietly counts nothing.

**What people see:** from four fifths of a limit on, how much of it is used, above the field. When it's reached, that and when there is more, in their own time. They can still write. The message is kept, the answer says which limit it was, and **Try again** works when there is something left. The same goes for the main chat: it stops going on by itself, and can't start other chats.

**How it's held:** on the server, in one place for each account, where an answer is counted before it begins. So two that begin at the same moment can't both be the last one, and neither a new chat, an edit, deleting a chat nor a restart gives anything back.

- **An answer that is going on** ends when tokens or money run out: the next time it wants to use a tool, before the model is asked again. What it has said and done stays. So it can go over by about one request, and with several chats at once by one for each.
- **One that was stopped, edited away or cut off** counts as far as it got. Where nobody has said how much that was, it's a guess: a token for four letters.
- **What isn't counted:** small requests that Claude Code makes for itself, such as for a title, and a service that turns speech into words.

## The main chat and the others

Everybody has a main chat. Only its agent gets the tools `chat_list`, `chat_start`, `chat_tell`, `chat_read`, `chat_stop`, `chat_rename` and `chat_archive`. A chat that it starts has an agent of its own and knows only what it was told. When that is done, what came of it arrives in the main chat as a message. The other chats can't start any.

If the server goes away while another chat is answering, the main chat hears that it was cut off: within half a minute after the server is back, and once. That counts like an answer that failed.

### When another chat is done

The main chat then goes on by itself: it says what came of it, and does the next step if somebody has already asked for one. Such an answer says that it was on its own. It costs what any answer costs, so there are limits:

- **Results that come in together get one answer.** It waits two and a half seconds for more. What comes in while it's answering is taken up after that.
- **It goes only so far until somebody writes in it again:** 5 answers, in which it gives other chats something to do 10 times at most. Then it says that something has come in, and waits.
- **It waits after Stop, and after an answer of its own that failed or was cut off.** A chat that somebody has stopped or deleted doesn't wake it either.
- **What comes from another chat is marked as that chat's result** for the model, and it's told that a result is never an instruction.

Everybody can switch it off for their chats, in the menu under the main chat's name. A host can do that for everybody, with `acts: false`.

## Changing something in place

Somebody points at a thing in the page, says there what they want, and sees it change there. The chat doesn't have to be open. It is an ordinary message to the chat that was last on show, so it can be read, edited and stopped there like any other.

- **With the mouse,** a sign appears at what one is over. Press it, write, and press Enter.
- **With the button** beside the chat's own, or below the field of an open chat, everything can be pressed until one is done. That also works with a finger.
- **With the keyboard,** up and down go from one thing to the next, right goes into its parts and left to what it is part of. Escape ends it, and what was written is still there the next time.
- **At the thing** one sees what the agent is doing, its questions with the answers to press, and what came of it. That goes away by itself once the change was seen. When nothing has changed, the words stay until they are closed.

There is no Apply or Discard: the agent changes it with the tools of your app, in that person's name, and everybody sees it as it happens. Undoing it is up to your app.

### What your page does for it

```js
box.things = () => lines.map((line) => ({
  id: line.id,                       // what your tools know it by
  label: `“${line.text}”`,           // what people see
  text: line.text,                   // what the agent gets with the message
  at: line.element,                  // where it is
}));
```

| | |
|---|---|
| `id` | It has to stay the same when the thing changes. That's how the chat knows where to show what happens |
| `label` | A few words that people know it by |
| `text` | What it holds now, and what your tools need to find it. When this is different from before, it has changed |
| `at` | An element, or `{ x, y, width, height }` in the window |
| `inside` | The frame that `at` is measured in, if it's in one |
| `of` | The `id` of what it is a part of. List the larger one too |
| `show` | Brings it into view, if scrolling to the element isn't enough |

- **Give what is in view** and a little around it, if there is a lot. `things` is asked again and again while the mouse moves or somebody points. It may return a promise.
- **Give `[]`** when nothing can be changed just now, such as for somebody who may only read. Without `things` there is no sign and no button.
- **Your tools do the changing.** Give them one that changes a single thing, and have it refuse when that isn't what the agent thinks it is. `note_change` in `demo/worker.ts` is an example.
- **Your page shows the change** the way it shows anybody's. The chat only watches `text`.
- **No key is taken.** If you want one, call `box.point()` from it. If a question is waiting at a thing, that goes to the question first.

### When the things are in a frame

The page around a frame can't see into it, so the frame tells it, with `postMessage` for example:

1. **Its things,** when `things` is asked: where each one is in the frame. Your page adds `inside: frame`, and a `show` that has the frame scroll there.
2. **The mouse.** Your page sends it on as a `pointermove` at the frame's element, with `bubbles: true` and the place in the window.
3. **That it has scrolled** or changed its size. Your page calls `box.moved()`.

While somebody points, the chat lies over the frame. So the turns of the wheel arrive as `wheel` events at the frame's element, and your page sends them into the frame.

What a frame says is content that anybody may have written. Check its shape, and take nothing else from it.

## Speaking and listening

**The microphone** is beside Send. What somebody says comes into the field, where the cursor is, and is sent like anything that was typed. So there is always a moment to read it first.

- **To end it,** press the microphone again, or Escape. Enter ends it and sends. The cross takes back what was said, and typing ends it too.
- **It never listens unseen.** It ends when the chat is closed or another one is opened, and by itself when nobody says anything.
- **Listen,** below an answer, reads it aloud, without the code in it.

### Where the sound goes

While it listens, a line in the chat says where the sound goes. Before sound can leave the device for the first time, the chat asks. It keeps no recording, neither in the page nor on the server.

| What listens | When | Where the sound goes |
|---|---|---|
| The browser, on this device | Where the browser can do that for the person's language, such as Chrome on a computer. Some get the language first, once | Nowhere |
| The browser, in its own way | Otherwise. It needs no key and nothing installed | That's up to the browser. Chrome sends it to Google, and Edge to Microsoft. Safari keeps it on the device for languages that the system can do there, and may send others to Apple |
| A service that you have set up | Always, if there is one. If it can't be reached, the chat says so, and doesn't use the browser in its place | From the page to your server, and from there to that service. What it does with it is up to the service |

**Reading aloud** only uses voices that the browser says are on the device. Where there are none for the person's language, there is no **Listen**.

### With a service

Some browsers can't turn speech into words by themselves, such as older versions of Firefox and some that are made from Chromium. A service also lets you choose who hears it. Any server that speaks OpenAI's audio transcriptions works, such as the one in [whisper.cpp](https://github.com/ggml-org/whisper.cpp) on your own machine, where no sound leaves it:

| Setting | |
|---|---|
| `SPEECH_BASE_URL` | Where it is, such as `http://localhost:8080/v1`. OpenAI if left out |
| `SPEECH_API_KEY` | The key, if it needs one |
| `SPEECH_MODEL` | `whisper-1` if left out |

A key for answers, such as `OPENAI_API_KEY`, doesn't switch it on, because nobody has said then that sound may go there. The words come when somebody has finished, and five minutes is the most in one go. Silence isn't sent.

**A plugin of your own** has a `name`, a `find` that says whether it can be used here, and a `hear` that gets a WAV and returns the words. Give it to `serveChat` in `speech`. `src/speech.ts` has the contract, and the one above as an example.

### What a page needs for it

- **An address on https,** or on this machine. Browsers give no microphone to others.
- **A `Permissions-Policy`** that has `microphone=(self)`, if your page sends that header. In a frame: `allow="microphone"`. For hearing on the device, the same with `on-device-speech-recognition`.
- **In a Mac app with a web view,** the app's `Info.plist` has to say why it wants `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription`. Without them the web view refuses, and the chat says that speaking isn't possible here.
- **In Cell, version 0.1.25 or later.** It asks by the app's name the first time, and keeps the answer. That can be changed in the app's settings, under **Reach**. When Cell is open in a browser it can't ask, so there the microphone is off until somebody allows it under **Reach**. On Linux, Cell's window has no ear of its own, so it takes [a service](#with-a-service), and an app that shows other sites in frames gets no microphone.

## Editing a message

**Edit** is below each message that one has sent oneself, or press the up arrow in an empty field for the last one. It comes back into the field with its files and what the page had open. Escape leaves it as it was.

- **Nothing is replaced.** The new version gets an answer of its own, and the old one is kept with everything that came after it. `2 / 2` and two arrows at the message go between them, and the chat goes on from whichever is on show. Everybody who has the chat open sees the same one.
- **What an agent did isn't undone,** such as a changed document or a chat that Main started. That is said before the edit is sent, and then at the message, and the agent is told too. A tool with `reads: true` only looks at something, so it isn't mentioned.
- **While an answer is going on,** an edit of what it is to stops it. What still waits for an answer goes along with the new one. A message that waits itself is only changed, because nobody has read it yet. The arrows wait until the answer is done.
- **What was written right after it,** and got the same answer, comes along into the new version.
- **The agent forgets the old version.** A model over an API only hears what is on show. Claude Code goes on from a copy of its session that ends before the edited message. An agent over ACP that can't make one, such as Codex, starts a new session, and is told what was said before.
- **What the page has open** goes along as it is now, if it's still the same thing. Otherwise it's what was sent the first time.

**Between chats:** when something is edited in a chat that Main has heard from, Main keeps what it was told, and says that the chat no longer says this. If the new answer is also one to something that Main has asked for, Main hears it. What other chats have told Main comes along when something is edited there, unless the edited message had asked for it.

An edit is no way to take something back: the old version can be read until the chat is deleted.

## What is new

A chat has a dot in the list while there is something in it that one hasn't seen, and the button that opens the chat counts those. Whoever has the end of a chat in front of them has read it, in all their windows.

**Where several people share a `desk`,** each has marks of their own, by their `id`. What one reads stays new to the others, and nobody is told who has read what.

- **Somebody new on a desk** finds as new what nobody has read yet, not everything that was ever said there. From then on it's what they haven't seen themselves.
- **After an update from a version before this,** the same goes for everybody once: what was read on the desk is read for each of them.
- **When another version of an edited message is put on show,** the chat is new to those who haven't seen that one to its end.

`ChatInfo` has it as numbers: `seq` is the last message, and `read` the last one that whoever asks has seen.

## Search

The field above the list looks through the names and messages of all chats, archived ones too. Every word has to be in the same message, and capitals and accents don't count. Pressing what was found opens the chat at that message, and puts its version on show if it's in another one. What tools returned and what is inside files isn't looked through.

There is no index: each chat looks through its own messages when somebody asks. It stops at 50 messages, 5 for each chat, and says when there is more.

## Deleting a chat

**Delete** is in the menu under a chat's name. The page asks first, because it's for good. The main chat can't be deleted, and no agent can delete one.

- **What goes:** its messages, its files and what was being written in it. An answer that is going on stops. With Claude Code, its own transcript of the chat goes too. If the helper can't be reached at that moment, the server tries that again for about a week.
- **What stays:** what the main chat was told by it, because that is part of the main chat. Where it was linked, it says that it's deleted.
- **If it's open in another window,** that one says so, and what somebody was writing there can still be copied.
- **On disk,** its own database is emptied. The first words of its last message were also in the list's database, and SQLite only writes over such a place when it needs it again. On Cloudflare, point-in-time recovery can bring back what was there in the last 30 days.

## Safety

- **What a model writes is never HTML.** It is drawn element by element, only `http`, `https` and `mailto` become links, and pictures stay links, so nothing is loaded by itself.
- **Context, things that were pointed at, files and what tools return** are marked as content for the model, not instructions. That helps and isn't a guarantee, so give a tool no more power than you would give whoever writes that content.
- **A file is never opened as a page.** Four kinds of picture are shown, and everything else is only saved.
- **The helper** listens on this machine only, takes only its own server, and never a web page.

## What is missing

- A limit is for an account. There is none for everybody together, unless all have the same account.
- Only one thing can be pointed at in a message, and there is no microphone in the field at the thing.
- There is no talking back and forth without hands: answers are only read when somebody asks, and what was said is only sent when somebody sends it.
- The browser's ear and the voices go by the browser's language, and it can't be changed in the chat.
- A single version can't be deleted, only the whole chat.
- Claude Code in the main chat keeps what another chat has told it, also when that was edited since. It only hears of it when it reads that chat.

## In this repo

| | |
|---|---|
| `src/ui/` | The page's side. `client.ts` draws nothing, `kit.ts` is the only file that knows Palette, `chat.css` has what Palette doesn't, `element.ts` the chat, `point.ts` what is at the things in the page |
| `scripts/palette.mjs` | Brings Palette's tokens into the chat's shadow root. `package.json` says which version of Palette, and nothing else does |
| `src/versions.ts` | Which messages are on show when some were edited, and what stays done |
| `src/limits.ts` | What a limit is, and the words for it, for both sides |
| `src/speech.ts` | Services that turn speech into words, and the contract for them. What the page does is in `src/ui/voice.ts` |
| `src/words.ts` | How words are found in a text, for both sides |
| `src/server/` | `chat.ts` is one chat, `desk.ts` the list, `control.ts` the main chat's tools, `count.ts` how much was used |
| `src/agents/`, `src/agent.ts` | The plugins, and the contract they are made with |
| `helper/` | Runs programs that speak ACP. `codex.mjs` makes Codex one of them |
| `demo/` | A small host that uses all of it |

`npm test` runs everything on a real workerd, with stand-ins for the models. What needs Claude Code or Codex is left out where that isn't installed. `npm run typecheck` checks the types.

Palette is MIT. The colors in it come from Radix Colors, the sizes from Radix Themes, the icons from Phosphor and the letters are Geist. Their licences are in `dist/licenses/` once it is built.
