// <chat-box>: the chat in a page. One element, three forms: floating over the page, a sidebar beside it, or filling the
// place it is in. It draws into a shadow of its own, so the page's styles and its styles don't reach each other.
import { first, limitOf, near, reached, share } from "../limits";
import type { ChatInfo, FileInfo, Hit, Message, Part, Use } from "../protocol";
import { LIMITS } from "../protocol";
import { standsOf } from "../versions";
import { has, wordsOf } from "../words";
import { question } from "./ask";
import css from "./chat.css";
import { ChatClient } from "./client";
import type { OpenChat } from "./client";
import { confirm, dress, face, fill, h, icon, iconButton, mark, menuAt, menuOn } from "./kit";
import type { Item, Items } from "./kit";
import { copy, show } from "./markdown";
import { Pointing } from "./point";
import type { Around, Thing } from "./point";
import { Mouth, aloud, canHear, canRecord, joined, ownEar, recordingEar } from "./voice";
import type { Hearing } from "./voice";

export type Form = "floating" | "sidebar" | "page";
export interface Context { /** What people see, such as a title. */ label: string; /** What the agent gets with it. */ text: string }
export interface Suggestion { label: string; text?: string }
export interface HostEvent { chat: string; name: string; detail: unknown }

interface Attachment { key: string; name: string; size: number; info?: FileInfo; error?: string }
/** A message that somebody is changing, with what goes along with it. */
interface Editing { id: string; seq: number; text: string; files: Attachment[]; context: Context | null; thing?: Said }
/** What a message was about, of what the page has. */
type Said = Pick<Thing, "id" | "label" | "text">;
/** Somebody is speaking. `act` is null while it isn't known yet what listens. What is said goes between `before` and `after`. */
interface Speaking { chat: string; act: Hearing | null; live: boolean; where: string; state: "waits" | "gets" | "on" | "ends"; since: number; before: string; after: string }
const FORMS: Form[] = ["floating", "sidebar", "page"];
const WIDTH = { min: 320, first: 640 };

export class ChatBox extends HTMLElement {
  static observedAttributes = ["src", "form", "open", "chat", "theme", "heading", "voice"];
  /** Gives a pass for each connection, for a host that doesn't use cookies. Set it before the element is in the page. */
  pass: (() => Promise<string> | string) | undefined;
  /** What is open or selected in the page. Asked before each message. People see its label, and can leave it out. */
  context: (() => Context | null) | null = null;
  /** What in the page can be pointed at, in its order. With it, people can change something by pointing at it. See README.md. */
  get things(): (() => Thing[] | Promise<Thing[]>) | null { return this.named; }
  set things(things) { this.named = things; this.draw(); }
  private named: (() => Thing[] | Promise<Thing[]>) | null = null;
  /** Shown in the main chat while there is nothing in it. */
  suggestions: (Suggestion | string)[] = [];

  /** The connection, for a page that wants to do more with it. */
  client: ChatClient | null = null;
  private at: OpenChat | null = null;
  /** The id of the chat on show. */
  private now = "main";
  private listing = false;
  private left: string | null = null;
  private files = new Map<string, Attachment[]>();
  /** For each chat the message in it that is being changed. What was being written before waits until that's done. */
  private edits = new Map<string, Editing>();
  private shown = new Map<string, { el: HTMLElement; blocks: HTMLElement[]; keys: string[]; state: string }>();
  private stuck = true;
  /** Opened just now, so the next drawing puts the cursor where one writes. */
  private wanting = false;
  /** Takes back the drawing that is due. null: none is. */
  private waiting: (() => void) | null = null;
  private ends: (() => void)[] = [];
  private unwatch: (() => void) | null = null;

  private launcher = h("button", { type: "button", class: "launcher ui-button ui-main ui-only", onclick: () => { this.open = !this.open; } }, icon("chat"), h("span", { class: "count", hidden: true }));
  private pointer = h("button", { type: "button", class: "launcher pointer ui-button ui-only", title: "Change something in the page", "aria-label": "Change something in the page", hidden: true, onclick: () => { this.makeWay(); void this.pointing.point(undefined, false); } }, mark());
  private seek = h("input", { type: "search", class: "ui-input", placeholder: "Search", "aria-label": "Search all chats", maxlength: LIMITS.find, autocomplete: "off" });
  private entries = h("div", { class: "entries" });
  private usage = h("details", { class: "usage ui-group", hidden: true });
  private listTitle = h("h2", { class: "ui-title" });
  private list = h("nav", { class: "list", "aria-label": "Chats" },
    h("header", { class: "ui-bar" }, this.listTitle, iconButton("plus", "New chat", () => this.create()), iconButton("close", "Back to the chat", () => { this.listing = false; this.draw(); }, "back")),
    this.seek, this.entries, this.usage);
  private called = h("button", { type: "button", class: "title ui-button ui-plain" });
  private settings = menuOn(this.called, () => { const now = this.client?.get(this.now); return !now ? [] : now.main ? this.setting() : this.acts(now); });
  private head = h("header", { class: "head ui-bar" }, this.called); // its menu looks for it at once
  private log = h("div", { class: "log", role: "log", tabindex: 0, "aria-label": "Messages" });
  private doing = h("p", { class: "ui-working", hidden: true });
  private resting = h("p", { class: "ui-soft", hidden: true }, "Something has come in. This chat goes on with it when you write.");
  private aside = h("p", { class: "ui-soft", role: "status", hidden: true }, "What was found is in another version of this chat. It can be shown when the answer is done.");
  private latest = iconButton("end", "To the newest message", () => { this.stuck = true; this.log.scrollTo({ top: this.log.scrollHeight, behavior: "smooth" }); }, "latest");
  private chips = h("div", { class: "chips", hidden: true });
  private editNote = h("p", {});
  private editBar = h("div", { class: "editbar", id: "editing", hidden: true }, h("p", {}, icon("edit"), h("strong", { class: "ui-grow" }, "Editing your message"), iconButton("close", "Don't edit it", () => this.unedit())), this.editNote);
  private words = h("textarea", { rows: 1, "aria-label": "Message", maxlength: LIMITS.text });
  private picker = h("button", { type: "button", class: "picker ui-button ui-plain" });
  private choices = menuOn(this.picker, () => this.pickable(), { long: () => this.models().length > 12, opened: () => this.learn() });
  private mic = iconButton("mic", "Speak", () => void this.speak(), "mic");
  private clock = h("span", { class: "clock", "aria-hidden": "true" });
  private voiceSays = h("strong", { class: "ui-grow", role: "status" });
  private voiceNote = h("p", {});
  private voiceEnd = iconButton("close", "Close", () => this.unspeak());
  private voiceBar = h("div", { class: "editbar voicebar", hidden: true }, h("p", {}, h("i", { class: "ui-dot ui-is-bad" }), this.voiceSays, this.clock, this.voiceEnd), this.voiceNote);
  private go = h("button", { type: "button", class: "ui-button ui-main ui-only", title: "Send", "aria-label": "Send", onclick: () => this.send() }, icon("send"));
  private halt = h("button", { type: "button", class: "ui-button ui-main ui-only", title: "Stop", "aria-label": "Stop", onclick: () => this.at?.stop() }, icon("stop"));
  private aims = h("button", { type: "button", class: "ui-button ui-plain ui-only", title: "Point at something in the page", "aria-label": "Point at something in the page", hidden: true, onclick: () => { this.makeWay(); void this.pointing.point(undefined, false); } }, mark());
  private input = h("input", { type: "file", multiple: true, hidden: true, onchange: () => { this.attach([...this.input.files ?? []]); this.input.value = ""; } });
  private form_ = h("form", { class: "write", onsubmit: (e: Event) => { e.preventDefault(); this.send(); } }, this.editBar, this.voiceBar, this.chips, this.words,
    h("div", { class: "tools" }, iconButton("attach", "Add files", () => this.input.click()), this.aims, this.picker, this.choices.menu, h("span", { class: "ui-grow" }), this.mic, this.halt, this.go), this.input);
  private offline = h("p", { class: "offline ui-notice ui-is-wait", role: "status", hidden: true }, "No connection. What you write is sent when it's back.");
  private limit = h("p", { class: "limit ui-notice ui-is-wait", role: "status", hidden: true });
  private talk = h("div", { class: "talk" }, this.head, this.settings.menu, h("div", { class: "scroll" }, this.log, this.latest), this.offline, this.limit, this.form_);
  private edge = h("div", { class: "edge", role: "separator", "aria-orientation": "vertical", "aria-label": "Width of the chat", tabindex: 0 });
  private panel = h("section", { class: "panel", "aria-label": "Chat" }, this.edge, this.list, this.talk);
  /** Around everything, so that Palette's tokens reach the menus and dialogs too. */
  private whole = h("div", { class: "ui whole" }, this.panel, this.pointer, this.launcher);
  private pointing: Pointing = new Pointing(this, this.around(), css);
  private around(): Around {
    return {
      things: () => this.things?.() ?? null,
      chat: () => { if (this.at!.gone) this.enter("main"); return this.at!; },
      say: (text, thing) => this.at!.send(text, [], this.nowOpen(), undefined, thing),
      reveal: (chat, { id, seq }) => { this.enter(chat.id); this.open = true; this.listing = false; this.stuck = false; this.target = { message: id, seq }; this.draw(); },
      done: ({ id }) => { if (id !== this.now) this.client?.leave(id); },
      read: ({ id }, { seq }) => { const chat = this.client?.get(id); if (chat && seq > chat.read) { chat.read = seq; this.client!.read(id, seq); this.draw(); } },
    };
  }

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    dress(root, css);
    root.append(this.whole);
    this.log.addEventListener("scroll", () => {
      this.scrolled();
      if (this.log.scrollTop < 200) this.at?.older();
    }, { passive: true });
    this.words.addEventListener("input", () => { if (this.speaking?.live) this.hush(); this.trouble = ""; this.keepDraft(); this.drawWrite(); });
    this.words.addEventListener("focus", () => this.drawChips());
    this.words.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.send(); }
      // Up in an empty field takes what one has said last, as in other chats.
      if (e.key === "ArrowUp" && !this.words.value && !this.editing && !this.attached.length && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) { const last = this.at?.messages.findLast((m) => this.mine(m)); if (last) { e.preventDefault(); this.edit(last); } }
    });
    this.words.addEventListener("paste", (e) => { const files = [...e.clipboardData?.files ?? []]; if (files.length) { e.preventDefault(); this.attach(files); } });
    this.seek.addEventListener("input", () => this.look());
    this.seek.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.seek.value) { e.preventDefault(); this.seek.value = ""; this.look(); }
      if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); this.entries.querySelector<HTMLElement>(".entry")?.focus(); }
    });
    this.entries.addEventListener("keydown", (e) => {
      const by = { ArrowDown: 1, ArrowUp: -1 }[e.key], all = [...this.entries.querySelectorAll<HTMLElement>(".entry, summary")], at = all.indexOf(this.shadowRoot!.activeElement as HTMLElement);
      if (!by || at < 0) return;
      e.preventDefault();
      if (at + by < 0) this.seek.focus(); else all[at + by]?.focus();
    });
    this.panel.addEventListener("dragover", (e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); this.panel.classList.add("drop"); } });
    this.panel.addEventListener("dragleave", (e) => { if (!this.panel.contains(e.relatedTarget as Node)) this.panel.classList.remove("drop"); });
    this.panel.addEventListener("drop", (e) => { e.preventDefault(); this.panel.classList.remove("drop"); this.attach([...e.dataTransfer?.files ?? []]); });
    // Escape ends the speaking, and then the editing, wherever the keyboard is in here, and only the next one closes the chat.
    this.panel.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (this.speaking) { e.preventDefault(); e.stopPropagation(); void this.spoken(); } else if (this.editing) { e.preventDefault(); e.stopPropagation(); this.unedit(); } else if (this.form === "floating") { this.open = false; this.launcher.focus(); }
    });
    this.resizing();
  }

  // ---- What a page can set ----

  get form(): Form { const form = this.getAttribute("form") as Form; return FORMS.includes(form) ? form : "floating"; }
  set form(form: Form) { this.setAttribute("form", form); }
  get open(): boolean { return this.hasAttribute("open") || this.form === "page"; }
  set open(open: boolean) { this.toggleAttribute("open", open); }
  /** The chat on show, by its id. */
  get chat(): string { return this.now; }
  set chat(id: string) { this.setAttribute("chat", id); }
  /** Looks again at what the page has open. Call it when that changes while the chat is open. */
  refresh(): void { this.left = null; this.drawChips(); }
  /** Things have moved or changed in a way that can't be seen from here, such as in a frame. */
  moved(): void { void this.pointing.look(true); }
  /** Lets somebody point at something and say what should change there, such as on a key of the page's own. With the id of a thing it's at that one already. */
  async point(id?: string): Promise<void> { this.makeWay(); await this.pointing.point(id); }
  /** The chat may lie over what one wants to point at. What comes of it shows at its place. */
  private makeWay(): void { if (this.things && this.open && (this.form === "floating" || innerWidth <= 640)) this.open = false; }
  /** Says something as the person, such as from a button in the page. */
  say(text: string): void { this.open = true; if (this.at?.gone) this.enter("main"); this.at?.send(text, [], this.given()); this.stuck = true; }

  connectedCallback(): void {
    const src = this.getAttribute("src") ?? "/chat";
    const kept = this.recall<{ form?: Form; open?: boolean; chat?: string; width?: number }>("place") ?? {};
    // What somebody chose here before counts more than what the page starts with.
    if (this.form !== "page") { if (kept.form && kept.form !== "page") this.form = kept.form; if (kept.open !== undefined) this.toggleAttribute("open", kept.open); }
    if (kept.width) this.panel.style.setProperty("--width", `${kept.width}px`);
    const parent = this.parentElement && getComputedStyle(this.parentElement).display;
    this.classList.toggle("beside", !!parent && /flex|grid/.test(parent)); // otherwise the sidebar lies over the page
    this.client = new ChatClient({ url: src, pass: this.pass });
    this.client.onhost = (detail) => this.dispatchEvent(new CustomEvent<HostEvent>("chat-host", { detail, bubbles: true, composed: true }));
    this.client.ongone = (id) => { this.remember(`draft:${id}`, undefined); this.files.delete(id); this.edits.delete(id); this.hits = this.hits?.filter((hit) => hit.chat !== id) ?? null; };
    this.ends = [() => clearTimeout(this.typing), this.client.watch(() => this.draw()), listen(document, "visibilitychange", () => this.seen()), this.mouth.watch(() => this.draw()), () => { this.speaking?.act?.drop(); this.speaking = null; this.service = undefined; this.asking = null; clearTimeout(this.tick); }, () => { this.waiting?.(); this.waiting = null; }];
    const wide = new ResizeObserver(() => { const is = this.panel.clientWidth >= 600; if (is !== this.panel.classList.contains("wide")) { this.panel.classList.toggle("wide", is); this.draw(); } if (this.stuck) this.log.scrollTop = this.log.scrollHeight; });
    wide.observe(this.panel);
    this.ends.push(() => wide.disconnect());
    this.enter(this.getAttribute("chat") ?? kept.chat ?? "main");
    this.pointing.connect();
    this.draw();
  }
  disconnectedCallback(): void {
    this.pointing.disconnect();
    for (const end of this.ends.splice(0)) end();
    this.unwatch?.(); this.unwatch = null;
    this.client?.close(); this.client = null; this.at = null;
    this.seek.value = ""; this.hits = null; this.listKey = "";
  }
  attributeChangedCallback(name: string, before: string | null, now: string | null): void {
    if (before === now || !this.client) return;
    if (name === "src") { this.disconnectedCallback(); this.connectedCallback(); return; }
    if (name === "chat" && now) this.enter(now);
    if (name === "open" || name === "form") {
      this.remember("place", { ...this.recall<object>("place"), form: this.form, open: this.open });
      if (this.open) { this.stuck = true; this.wanting = true; } else { this.hush(); this.mouth.stop(); } // nothing listens that one can't see
      this.dispatchEvent(new CustomEvent("chat-toggle", { detail: { open: this.open, form: this.form }, bubbles: true, composed: true }));
    }
    this.draw();
  }

  /** Shows a chat. */
  private enter(id: string): void {
    if (this.at?.id === id) { this.listing = false; this.draw(); return; }
    const before = this.at?.id;
    this.hush(); this.mouth.stop(); this.trouble = "";
    this.unwatch?.();
    this.now = id; this.at = this.client!.chat(id);
    if (before && !this.pointing.holds(before)) this.client!.leave(before);
    this.unwatch = this.at.watch(() => this.draw());
    this.listing = false; this.stuck = true; this.left = null; this.target = null; this.place = null; this.aside.hidden = true;
    this.shown.clear(); this.log.replaceChildren();
    this.words.value = this.edits.get(id)?.text ?? this.recall<string>(`draft:${id}`) ?? "";
    this.remember("place", { ...this.recall<object>("place"), chat: id });
    if (this.open && this.shadowRoot!.activeElement) this.words.focus();
    this.draw();
  }

  // ---- Drawing. Everything is drawn from what the client knows, at most once a frame. ----

  private draw(): void { this.waiting ??= soon(() => { this.waiting = null; if (this.client) this.drawNow(); }); }
  private drawNow(): void {
    const { client, at, open, form } = this;
    if (!client || !at) return;
    const count = client.unread;
    this.launcher.hidden = form === "page" || (form === "sidebar" && open);
    this.launcher.setAttribute("aria-label", count ? `Chat, ${count} with something new` : "Chat");
    this.launcher.setAttribute("aria-expanded", String(open));
    this.launcher.firstElementChild!.replaceWith(icon(open ? "down" : "chat"));
    const badge = this.launcher.querySelector<HTMLElement>(".count")!;
    badge.hidden = open || !count; badge.textContent = String(count);
    this.panel.inert = !open;
    this.pointer.hidden = this.launcher.hidden || !this.things;
    this.aims.hidden = !this.things;
    // A chat that went away, or was never there.
    if (client.ready && client.chats.length && !client.get(at.id) && !this.making.has(at.id) && !at.gone) { this.enter("main"); return; }
    if (!open) return;
    if (this.talks) void this.ask();
    if (this.wanting) { this.wanting = false; this.words.focus(); }
    this.panel.classList.toggle("listing", this.listing);
    this.offline.hidden = at.live || !at.ready || at.gone;
    this.drawList(); this.drawUse(); this.drawHead(); this.drawLog(); this.drawWrite(); this.drawChips(); this.seen();
  }

  private making = new Set<string>();
  private create(): void {
    const id = this.client!.create();
    this.making.add(id);
    // The list says when it's there, and only then it can be opened.
    const stop = this.client!.watch(() => { if (this.client?.get(id)) { stop(); this.enter(id); this.making.delete(id); this.words.focus(); } });
  }

  private listKey = "";
  private drawList(): void {
    const { chats } = this.client!, query = this.seek.value.trim(), key = JSON.stringify([chats, this.now, Math.floor(Date.now() / 60_000), this.getAttribute("heading"), query, this.hits, this.missed]);
    if (key === this.listKey) return;
    this.listKey = key;
    this.listTitle.textContent = this.getAttribute("heading") ?? "Chats";
    const at = (this.shadowRoot!.activeElement as HTMLElement | null)?.dataset, focused = at?.hit ? `[data-hit="${CSS.escape(at.hit)}"]` : at?.chat ? `[data-chat="${CSS.escape(at.chat)}"]` : null;
    if (query) this.drawFound(query);
    else {
      const others = chats.filter((c) => !c.main && !c.archived), away = chats.filter((c) => c.archived), folded = !this.entries.querySelector("details")?.open;
      const main = chats.find((c) => c.main);
      fill(this.entries, main && this.entry(main),
        others.length ? h("ul", { class: "ui-list" }, ...others.map((c) => h("li", {}, this.entry(c)))) : h("p", { class: "none" }, "Chats you start, and those that Main starts for you, are listed here."),
        away.length ? h("details", { class: "ui-group", open: !folded }, h("summary", { class: "ui-item" }, h("span", { class: "ui-item-text" }, "Archived"), h("small", {}, String(away.length))), h("ul", { class: "ui-list" }, ...away.map((c) => h("li", {}, this.entry(c))))) : null);
    }
    if (focused) this.entries.querySelector<HTMLElement>(focused)?.focus();
  }

  // ---- How much was used ----

  private useKey = "";
  private drawUse(): void {
    const use = this.client!.use, key = JSON.stringify(use);
    if (key === this.useKey) return;
    this.useKey = key;
    const full = use && reached(use), some = use && (full || near(use));
    this.limit.hidden = !some;
    if (some) this.limit.textContent = `${full ? `${limitOf(full)} is reached.` : `${share(some.span, some.kind)} used.`} It starts again ${when(some.span.ends)}.`;
    this.usage.hidden = !use || !use.spans.some((s) => s.answers || s.most);
    if (!use || this.usage.hidden) return;
    const { span, kind } = first(use);
    fill(this.usage, h("summary", { class: "ui-item", title: "How much was used" }, h("span", { class: "ui-item-text" }, `${share(span, kind)} ${since(span)}`)),
      h("dl", {}, ...use.spans.flatMap((s) => [h("dt", {}, capital(since(s))), h("dd", {}, (["answers", "tokens", "cost"] as const).filter((k) => s[k] || s.most?.[k] !== undefined || k === "answers").map((k) => share(s, k)).join(", "))])),
      h("p", {}, use.shared ? "All chats of everybody who shares this with you." : "All your chats together."));
  }

  // ---- Looking for something in all chats ----

  /** What was found. null: it's still looking. */
  private hits: Hit[] | null = null;
  private more = false;
  private missed = "";
  private typing: ReturnType<typeof setTimeout> | undefined;
  private look(): void {
    const query = this.seek.value.trim();
    clearTimeout(this.typing);
    this.hits = null; this.missed = ""; this.entries.scrollTop = 0;
    if (query) this.typing = setTimeout(() => {
      this.client?.find(query).then((found) => { if (!found || this.seek.value.trim() !== query) return; this.hits = found.hits; this.more = found.more; this.draw(); },
        () => { if (this.seek.value.trim() === query) { this.missed = "There is no connection, so only names were looked at."; this.draw(); } });
    }, 180);
    this.draw();
  }
  private drawFound(query: string): void {
    const { hits, client } = this, words = wordsOf(query), names = client!.chats.filter((c) => has(c.name, words));
    const says = this.missed || (!hits ? "Looking" : !hits.length && !names.length ? `Nothing with “${query}” in any chat.` : hits.length && this.more ? "There is more. Another word narrows it down." : "");
    fill(this.entries,
      names.length ? h("ul", { class: "names ui-list" }, ...names.map((c) => h("li", {}, this.entry(c)))) : null,
      hits?.length ? h("ul", { class: "ui-list", "aria-label": "Messages" }, ...hits.map((hit) => h("li", {}, this.hit(hit)))) : null,
      says ? h("p", { class: "none", role: "status" }, says) : null);
  }
  private hit(hit: Hit): HTMLElement {
    const chat = this.client!.get(hit.chat), who = hit.from.kind === "person" ? "" : `${hit.from.name}: `;
    const button = h("button", { type: "button", class: "entry hit ui-item", onclick: () => { this.enter(hit.chat); this.listing = false; this.stuck = false; this.target = hit; this.showed = null; this.draw(); } },
      h("span", { class: "ui-item-text" }, `${chat?.name ?? ""}${chat?.archived ? " (archived)" : ""}`), h("small", {}, `${hit.aside ? "Another version, " : ""}${ago(hit.at)}`),
      h("span", { class: "said" }, who, ...hit.text.map((t, i) => (i % 2 ? h("mark", {}, t) : t))));
    button.dataset.hit = hit.message;
    return button;
  }
  /** The message to show, once it's here. */
  private target: Pick<Hit, "message" | "seq" | "aside"> | null = null;
  /** What was on show when its version was asked for. */
  private showed: Message[] | null = null;
  private reach(at: OpenChat): void {
    const { target, log } = this;
    if (!target || !at.ready) return;
    const el = this.shown.get(target.message)?.el;
    if (!el && target.aside) {
      // It's in another version, which comes on show first, unless somebody is answering in this one.
      if (at.busy) { this.aside.hidden = false; this.target = null; }
      else if (!this.showed) { this.showed = at.messages; at.turn(target.message); }
      else if (this.showed !== at.messages) this.target = null; // something came, and it isn't in there
      return;
    }
    // Older ones come a page at a time, until it's among them. "Try again" can have taken it away.
    if (!el) { if (at.more && (at.messages[0]?.seq ?? 0) > target.seq) at.older(); else this.target = null; return; }
    this.target = null; this.stuck = false;
    log.scrollTop = el.offsetTop - Math.max(24, (log.clientHeight - el.offsetHeight) / 2);
    el.classList.add("found");
    setTimeout(() => el.classList.remove("found"), 2400);
  }

  private entry(chat: ChatInfo): HTMLElement {
    const fresh = chat.seq > chat.read && chat.state !== "working" && chat.id !== this.now;
    const says = { idle: "", working: "Working", waiting: "Waiting for you", failed: "Didn't work" }[chat.state];
    // Ink for something new, and the agent's color while one is at work.
    const mark = chat.state === "working" ? h("i", { class: "ui-working" }) : says || fresh ? h("i", { class: `ui-dot ${{ waiting: "ui-is-wait", failed: "ui-is-bad", idle: "unread" }[chat.state]}` }) : null;
    const button = h("button", { type: "button", class: `entry ui-item ${chat.state}${fresh ? " fresh" : ""}${chat.main ? " main" : ""}`, title: says || null, onclick: () => { this.enter(chat.id); this.listing = false; } },
      h("span", { class: "ui-item-text" }, chat.name, h("small", {}, says || chat.last || "Nothing said yet")), h("span", { class: "when" }, h("small", {}, chat.seq ? ago(chat.at) : ""), mark));
    button.dataset.chat = chat.id;
    if (chat.id === this.now) button.setAttribute("aria-current", "true");
    if (!chat.main) button.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const open = () => { if (button.isConnected) menuAt(button, this.acts(chat)); };
      // On a Mac and on Linux this comes while the button of the mouse is still down, and letting go would close the menu.
      if (e.buttons) addEventListener("pointerup", () => setTimeout(open), { once: true }); else open();
    });
    return button;
  }
  private acts(chat: ChatInfo): Item[] {
    return [{ label: "Rename", run: () => this.rename(chat) }, { label: chat.archived ? "Bring back" : "Archive", run: () => { this.client!.archive(chat.id, !chat.archived); if (!chat.archived && chat.id === this.now) this.enter("main"); } },
      { label: "Delete", bad: true, run: () => void this.discard(chat) }];
  }
  private async discard(chat: ChatInfo): Promise<void> {
    let text = `${chat.state === "working" || chat.state === "waiting" ? "It's in the middle of something, which stops. " : ""}Its messages and files will be gone for good. What it has already told Main stays there.`;
    while (await confirm(this.whole, { title: `Delete “${chat.name}”?`, text, yes: "Delete" })) {
      if (!this.client || !this.client.get(chat.id)) return;
      if (this.client.delete(chat.id)) { if (chat.id === this.now) { this.enter("main"); this.words.focus(); } return; }
      text = "There is no connection, so it wasn't deleted. Try again when it's back.";
    }
  }
  /** What can be set for the main chat. */
  private setting(): Item[] {
    const { acts } = this.at!;
    return [{ label: "Go on by itself", about: "When another chat is done, this one says what came of it and does the next step you asked for.", checked: !!acts.on, run: () => this.at?.act(!acts.on) }];
  }
  private rename(chat: ChatInfo): void {
    this.enter(chat.id); // also if it's on show already: the list may be in front of it
    const input = h("input", { value: chat.name, maxlength: LIMITS.name, "aria-label": "Name of the chat", class: "rename ui-input" });
    let over = false;
    const done = (keep: boolean) => { if (over) return; over = true; if (keep && input.value.trim()) this.client?.rename(chat.id, input.value); input.remove(); this.headKey = ""; this.draw(); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") { e.stopPropagation(); done(false); } });
    input.addEventListener("blur", () => done(true));
    // The header has to show this chat first, because the field takes the place of its name.
    this.drawNow();
    this.called.replaceWith(input); input.select(); input.focus();
  }

  private headKey = "";
  private drawHead(): void {
    const chat = this.client!.get(this.now), { form } = this, count = this.client!.chats.filter((c) => !c.archived && c.id !== this.now && c.seq > c.read && c.state !== "working").length;
    const { acts, gone } = this.at!, sets = !!chat?.main && acts.on !== null;
    const wide = this.panel.classList.contains("wide"), key = JSON.stringify([chat?.name, chat?.main, chat?.archived, form, count, this.listing, sets, gone, wide]);
    if (key === this.headKey || this.head.querySelector("input")) return;
    this.headKey = key;
    // Where there is room for the list this folds it, and else it goes back to it.
    const all = iconButton(wide ? "side" : "left", count ? `All chats, ${count} with something new` : "All chats", () => { this.listing = !this.listing; this.draw(); }, `all${count ? " fresh" : ""}`);
    this.called.disabled = !chat || (chat.main && !sets);
    fill(this.called, h("span", {}, gone ? "Deleted" : chat?.name ?? ""), chat && (!chat.main || sets) && icon("down"));
    fill(this.head, all, this.called, h("span", { class: "ui-grow" }),
      iconButton("plus", "New chat", () => this.create(), "new"),
      form !== "page" && iconButton(form === "floating" ? "beside" : "float", form === "floating" ? "Show as a sidebar" : "Show as a floating window", () => { this.form = form === "floating" ? "sidebar" : "floating"; }),
      form !== "page" && iconButton("close", "Close", () => { this.open = false; this.launcher.focus(); }));
  }

  private drawLog(): void {
    const { log } = this, at = this.at!, tall = log.scrollHeight, top = log.scrollTop, first = this.shown.keys().next().value;
    const waiting: Message[] = at.unsent.map((u) => ({ id: u.id, seq: Infinity, at: Date.now(), from: { kind: "person", name: "" }, state: "queued", parts: [...(u.context ? [{ type: "context" as const, ...u.context }] : []), ...(u.thing ? [{ type: "context" as const, label: u.thing.label, text: u.thing.text, thing: u.thing.id }] : []), ...u.files.map((f) => ({ type: "file" as const, ...f })), ...(u.text ? [{ type: "text" as const, text: u.text }] : [])] }));
    // A new version that isn't there yet already stands where the old one was.
    const edited = at.unsent.find((u) => u.edits)?.edits, cut = at.messages.findIndex((m) => m.id === edited);
    const all = [...cut < 0 ? at.messages : at.messages.slice(0, cut), ...waiting], ids = new Set(all.map((m) => m.id));
    for (const [id, { el }] of this.shown) if (!ids.has(id)) { el.remove(); this.shown.delete(id); }
    log.querySelector(".empty")?.remove();
    let before: ChildNode | null = log.firstChild;
    for (const message of all) {
      const el = this.drawMessage(message, at, message === all.at(-1));
      if (el === before) before = before.nextSibling; else log.insertBefore(el, before);
    }
    this.doing.hidden = !at.activity;
    if (at.activity && this.doing.textContent !== at.activity) this.doing.textContent = at.activity;
    this.resting.hidden = !at.acts.rests;
    if (!at.busy) this.aside.hidden = true;
    if (log.lastChild !== this.aside) log.append(this.doing, this.resting, this.aside);
    if ((at.ready || at.gone) && !all.length) log.prepend(this.empty(at));
    // Older messages come in above, and what one was reading stays where it is.
    if (this.stuck) log.scrollTop = log.scrollHeight; else if (first && all[0] && all[0].id !== first && this.shown.has(first) && top < 400) log.scrollTop = top + log.scrollHeight - tall;
    this.settle();
    this.reach(at);
  }
  private scrolled(): void {
    this.stuck = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 60;
    this.latest.classList.toggle("on", !this.stuck);
    this.talk.classList.toggle("moved", this.log.scrollTop > 2);
    if (this.stuck) this.seen();
  }

  // ---- Versions of a message ----

  /** Where the message was whose version was changed, so that the other one comes to the same place, and the keyboard too. */
  private place: { id: string; top: number; way: string } | null = null;
  private versions({ id, versions = [] }: Message, at: OpenChat): HTMLElement | null {
    const now = versions.indexOf(id);
    if (versions.length < 2 || now < 0) return null;
    const way = (name: "left" | "right", label: string, to: string | undefined) => {
      const button = iconButton(name, label, () => {
        this.place = { id: to!, top: this.shown.get(id)!.el.offsetTop - this.log.scrollTop, way: name };
        this.stuck = false; at.turn(to!);
      }, name);
      button.disabled = !to || at.busy;
      if (at.busy) button.title = `${label}, when the answer is done`;
      return button;
    };
    return h("span", { class: "versions", role: "group", "aria-label": "Versions of this message" }, way("left", "The version before", versions[now - 1]), h("span", { "aria-label": `Version ${now + 1} of ${versions.length}` }, `${now + 1} / ${versions.length}`), way("right", "The next version", versions[now + 1]));
  }
  private settle(): void {
    const { place } = this, el = place && this.shown.get(place.id)?.el;
    if (!el) return;
    this.place = null;
    this.log.scrollTop = el.offsetTop - place.top;
    this.scrolled();
    const [way, other] = [place.way, place.way === "left" ? "right" : "left"].map((w) => el.querySelector<HTMLButtonElement>(`.versions .${w}`));
    (way?.disabled ? other : way)?.focus({ preventScroll: true });
  }

  /** Whether somebody here has said this. Nobody can change what others have said. */
  private mine({ from }: Message): boolean { const { me } = this.client!; return from.kind === "person" && !!me && from.id === me.id; }
  private get editing(): Editing | undefined { return this.edits.get(this.now); }
  /** Takes a message back into the field, with its files and what the page had open then. */
  private edit(message: Message): void {
    if (this.at!.gone) return;
    this.hush();
    const { id, seq, parts } = message, about = parts.find((p) => p.type === "context" && p.thing === undefined) as Context | undefined, thing = parts.find((p) => p.type === "context" && p.thing !== undefined) as (Context & { thing: string }) | undefined;
    if (this.editing?.id !== id) {
      const text = parts.flatMap((p) => (p.type === "text" ? p.text : [])).join("\n\n");
      this.edits.set(this.now, { id, seq, text, context: about ? { label: about.label, text: about.text } : null, ...(thing && { thing: { id: thing.thing, label: thing.label, text: thing.text } }),
        files: parts.flatMap((p) => (p.type === "file" ? { key: p.id, name: p.name, size: p.size, info: { id: p.id, name: p.name, mime: p.mime, size: p.size } } : [])) });
      this.words.value = text; this.chipKey = "";
    }
    this.drawNow();
    this.words.focus(); this.words.setSelectionRange(this.words.value.length, this.words.value.length);
    const el = this.shown.get(id)?.el, { log } = this;
    if (el && (el.offsetTop < log.scrollTop || el.offsetTop + el.offsetHeight > log.scrollTop + log.clientHeight)) log.scrollTop = el.offsetTop - 24;
  }
  /** Goes on with what was being written before. */
  private unedit(): void {
    this.hush();
    this.edits.delete(this.now);
    this.words.value = this.recall<string>(`draft:${this.now}`) ?? ""; this.chipKey = "";
    this.draw(); this.words.focus();
  }
  /** What comes of it, said before it's sent. */
  private drawEdit(): void {
    const { editing } = this, at = this.at!;
    this.editBar.hidden = !editing || at.gone;
    if (editing) this.words.setAttribute("aria-describedby", "editing"); else this.words.removeAttribute("aria-describedby");
    if (!editing) return;
    const where = at.messages.findIndex((m) => m.id === editing.id), message = at.messages[where], after = at.messages.slice(where + 1);
    const stands = message && standsOf(after), names = [...stands?.done ?? [], ...stands?.chats.map((c) => c.name) ?? []];
    const says = !message && !(at.more && (at.messages[0]?.seq ?? 0) > editing.seq) ? ["It isn't on show any more. What you send is one more version of it."]
      : message?.state === "queued" ? ["Nobody has read it yet, so it's only changed."]
      : [after.some((m) => m.state === "working") && "The answer that is going on stops.", "The old version is kept, with what came after it.", names.length > 0 && `Not undone: ${listed(names)}.`];
    const text = says.filter(Boolean).join(" ");
    if (this.editNote.textContent !== text) this.editNote.textContent = text;
  }

  private empty(at: OpenChat): HTMLElement {
    const says = (title: string, ...more: (Node | false | undefined)[]) => h("div", { class: "empty ui-empty" }, h("h3", { class: "ui-title" }, title), ...more), press = (label: string, onclick: () => void) => h("button", { type: "button", class: "ui-button", onclick }, label);
    if (at.gone) return says("This chat was deleted", h("p", {}, this.words.value ? "What you were writing is still below, so you can copy it." : "Somebody deleted it while it was open here."), h("div", { class: "ui-row" }, press("Go to Main", () => this.enter("main"))));
    if (at.needs.length) return says("Nobody can answer here yet", ...at.needs.map((n) => h("p", {}, n)));
    const main = this.client!.get(this.now)?.main;
    return says(main ? "What should happen?" : "A chat of its own",
      h("p", {}, main ? "This chat can start others and keep an eye on them. Ask for something, or for several things at once." : "It knows only what is said in it."),
      main && this.suggestions.length > 0 && h("div", { class: "ui-row" }, ...this.suggestions.map((s) => { const { label, text = label } = typeof s === "string" ? { label: s } : s; return press(label, () => { at.send(text, [], this.given()); this.stuck = true; }); })));
  }

  private drawMessage(message: Message, at: OpenChat, last: boolean): HTMLElement {
    const { from, state } = message;
    let kept = this.shown.get(message.id);
    if (!kept) { kept = { el: h("article"), blocks: [], keys: [], state: "" }; kept.el.append(h("div", { class: "parts" })); this.shown.set(message.id, kept); }
    const use = this.client!.use, full = use && reached(use);
    const { el, blocks, keys } = kept, parts = el.querySelector(".parts")!;
    const mine = this.mine(message) && !!message.seq && message.seq !== Infinity;
    el.className = `ui-message ${from.kind} ${state}${message.alone ? " alone" : ""}${this.editing?.id === message.id ? " editing" : ""}${this.reading === message.id ? " reading" : ""}${["found", "quiet"].map((c) => (el.classList.contains(c) ? ` ${c}` : "")).join("")}`; // these two are set elsewhere
    const groups = grouped(message.parts);
    while (blocks.length > groups.length) { blocks.pop()!.remove(); keys.pop(); }
    groups.forEach((group, i) => {
      const part = group[0]!, key = part.type === "text" ? "text" : JSON.stringify([group, state === "working", part.type === "chat" && this.lost(part.chat)]);
      if (part.type === "text" && keys[i] === "text") { if (from.kind !== "person") show(blocks[i]!, part.text); return; }
      if (keys[i] === key) return;
      const block = this.drawPart(group, message, at, blocks[i]);
      if (blocks[i]) blocks[i]!.replaceWith(block); else parts.append(block);
      blocks[i] = block; keys[i] = key;
    });
    el.setAttribute("aria-busy", String(state === "working")); // so that a screen reader waits for all of it
    const foot = JSON.stringify([state, message.error, last, from.name, at.agents.length, mine, message.versions, at.busy && !!(message.versions || state === "queued"), message.gone, last && full?.span.ends, from.kind === "agent" && this.talks && !!this.mouth.voice(this.language), this.reading === message.id]);
    if (kept.state !== foot) {
      kept.state = foot;
      for (const old of [...el.children]) if (old !== parts) old.remove();
      const time = new Date(message.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      if (from.kind === "chat") parts.before(h("header", {}, icon("chat"), `From ${from.name}`, h("small", {}, time)));
      if (from.kind === "agent" && from.name) parts.before(h("header", {}, face(from.name), from.name, h("small", { title: message.alone ? "It went on by itself, after another chat was done" : null }, message.alone ? `${time}, on its own` : time)));
      const says = { queued: at.busy ? "Goes along with the next answer" : "", stopped: "Stopped", cut: "The server went away in the middle of this.", failed: message.error ?? (from.kind === "chat" ? "" : "It didn't work."), done: "", working: "" }[state] || (message.gone ? "Something was edited there since, so that chat no longer says this." : "");
      const text = message.parts.flatMap((p) => (p.type === "text" ? p.text : [])).join("\n\n").trim();
      el.classList.toggle("quiet", mine && !says && !message.versions);
      if (says || mine || (from.kind === "agent" && state === "done" && text)) {
        const copying = h("button", { type: "button", class: "ui-button ui-plain", title: "Copy as Markdown", onclick: () => void copy(text, copying) }, icon("copy"), "Copy");
        el.append(h("footer", {}, says && h("span", { class: state === "failed" || state === "cut" ? "ui-bad" : null }, says),
          from.kind === "agent" && last && ["failed", "stopped", "cut"].includes(state) && h("button", { type: "button", class: "ui-button ui-plain", disabled: !!full, title: full ? `Not before it starts again, ${when(full.span.ends)}` : null, onclick: () => { this.stuck = true; at.retry(); } }, icon("refresh"), "Try again"),
          from.kind === "agent" && state === "done" && text && copying,
          from.kind === "agent" && state === "done" && text && this.talks && !!this.mouth.voice(this.language) && this.readButton(message.id, parts),
          this.versions(message, at),
          mine && h("button", { type: "button", class: "ui-button ui-plain", title: "Edit this message", onclick: () => this.edit(at.messages.find((m) => m.id === message.id) ?? message) }, icon("edit"), "Edit")));
      }
    }
    return el;
  }

  /** The message that is being read aloud. */
  private reading: string | null = null;
  private mouth = new Mouth();
  private readButton(id: string, parts: Element): HTMLElement {
    const on = this.reading === id;
    return h("button", { type: "button", class: "ui-button ui-plain aloud", title: on ? "Stop reading" : "Read it aloud, with a voice of this device", onclick: () => {
      if (this.reading === id) return this.mouth.stop();
      this.hush();
      const blocks = [...parts.querySelectorAll(".words")].flatMap((w) => aloud(w));
      this.mouth.read(blocks, this.language, () => { this.reading = null; this.redraw(id); });
      this.reading = id; this.redraw(id);
    } }, icon(on ? "stop" : "aloud"), on ? "Stop" : "Listen");
  }
  /** Draws it, and keeps the keyboard on the button, which is a new one then. */
  private redraw(id: string): void {
    const on = this.shadowRoot!.activeElement?.classList.contains("aloud") && this.shown.get(id)?.el.contains(this.shadowRoot!.activeElement);
    this.drawNow();
    if (on) this.shown.get(id)?.el.querySelector<HTMLElement>(".aloud")?.focus({ preventScroll: true });
  }

  /** Whether a chat that something refers to is gone. */
  private lost(id: string): boolean { return this.client!.ready && !this.client!.get(id); }
  private drawPart(group: Part[], message: Message, at: OpenChat, before?: HTMLElement): HTMLElement {
    const part = group[0]!;
    switch (part.type) {
      case "text": {
        if (message.from.kind === "person") return h("div", { class: "words ui-message ui-mine" }, h("p", {}, part.text));
        const el = h("div", { class: "words ui-prose" });
        show(el, part.text);
        return el;
      }
      case "context": if (part.thing !== undefined) return h("button", { type: "button", class: "about pointed", title: "Show where it is", onclick: () => void this.pointing.find(part.thing!) }, mark(), h("span", {}, part.label));
        return h("p", { class: "about", title: part.text.slice(0, 500) }, icon("page"), h("span", {}, part.label));
      case "file": return this.drawFile(part, at);
      case "stands": { const names = [...part.done, ...part.chats.map((c) => c.name)]; return h("p", { class: "about stands", title: names.join("\n") }, icon("check"), h("span", {}, `Done in another version, and not undone: ${listed(names)}`)); }
      case "chat": return h("button", { type: "button", class: "to-chat ui-button", disabled: this.lost(part.chat), onclick: () => this.enter(part.chat) }, icon("chat"), h("span", {}, part.name), this.lost(part.chat) ? h("small", {}, "Deleted") : icon("right"));
      case "question": return question(part, message.state === "working" && part.answer === undefined, (text) => at.answer(part.id, text));
      case "step": {
        const steps = group as Extract<Part, { type: "step" }>[], going = steps.some((s) => s.state === "running"), wrong = steps.filter((s) => s.state === "failed").length;
        const about = steps.length === 1 ? steps[0]!.title : `${steps.at(-1)!.title}, and ${steps.length - 1} more`;
        return h("details", { class: "steps ui-group", open: (before as HTMLDetailsElement | undefined)?.open ?? false }, h("summary", { class: "ui-item" }, going && h("i", { class: "ui-working" }), h("span", { class: "ui-item-text" }, about), wrong > 0 && h("small", { class: "ui-bad" }, wrong === 1 ? "1 didn't work" : `${wrong} didn't work`)),
          h("ol", {}, ...steps.map((s) => h("li", { class: s.state }, s.state === "failed" ? icon("close") : s.state === "done" ? icon("check") : h("i", { class: "ui-working" }), h("div", {}, s.title, s.detail && h("pre", {}, s.detail))))));
      }
    }
  }
  private drawFile(file: FileInfo, at: OpenChat): HTMLElement {
    const el = h("button", { type: "button", class: "file ui-card", title: `Save ${file.name}`, onclick: async () => {
      const blob = await at.download(file.id).catch(() => null);
      if (!blob) { el.classList.add("ui-bad"); return; }
      const url = URL.createObjectURL(blob);
      h("a", { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } }, icon("page"), h("span", {}, file.name, h("small", {}, size(file.size))));
    if (/^image\/(png|jpeg|gif|webp)$/.test(file.mime)) at.download(file.id).then((blob) => {
      const url = URL.createObjectURL(blob);
      el.classList.add("picture");
      el.replaceChildren(h("img", { src: url, alt: file.name, onload: () => { URL.revokeObjectURL(url); if (this.stuck) this.log.scrollTop = this.log.scrollHeight; } }));
    }, () => {});
    return el;
  }

  /** Whoever looks at the end of a chat has read it. */
  private seen(): void {
    const chat = this.client?.get(this.now);
    if (chat && this.open && this.stuck && chat.seq > chat.read && document.visibilityState === "visible" && (!this.listing || this.panel.classList.contains("wide"))) { chat.read = chat.seq; this.client!.read(chat.id, chat.seq); }
  }

  // ---- Writing ----

  private get attached(): Attachment[] { if (this.editing) return this.editing.files; let all = this.files.get(this.now); if (!all) this.files.set(this.now, all = []); return all; }
  private attach(files: File[]): void {
    if (this.at!.gone) return;
    const { attached, now } = this, at = this.at!;
    for (const file of files) {
      const one: Attachment = { key: crypto.randomUUID(), name: file.name, size: file.size };
      if (attached.length >= LIMITS.files) one.error = `${LIMITS.files} files at most`; else if (file.size > LIMITS.file) one.error = `Over ${LIMITS.file / 1024 / 1024} MB`;
      else at.upload(file).then((info) => { one.info = info; }, (e) => { one.error = e.message; }).finally(() => { if (this.now === now) { this.chipKey = ""; this.drawChips(); this.drawWrite(); } });
      attached.push(one);
    }
    this.chipKey = ""; this.drawChips(); this.drawWrite();
    this.words.focus();
  }
  private page(): Context | null { try { return this.context?.() ?? null; } catch (e) { console.error(e); return null; } }
  /** What the page has open, unless somebody has left it out. */
  private nowOpen(now = this.page()): Context | null { return now && now.label !== this.left ? { label: String(now.label), text: String(now.text) } : null; }
  private given(): Context | null {
    const now = this.page();
    // An edited message keeps what it was about. If the page still has that open, it goes along as it is now.
    if (this.editing) { const { context } = this.editing; return context && now?.label === context.label ? { label: context.label, text: String(now.text) } : context; }
    return this.nowOpen(now);
  }
  private chipKey = "";
  private drawChips(): void {
    const about = this.given(), { attached, editing } = this, thing = editing?.thing, key = JSON.stringify([about?.label, thing?.label, attached]);
    if (key === this.chipKey) return;
    this.chipKey = key;
    const chip = (name: string, gone: () => void, className = "", more = "") => h("span", { class: `chip ui-chip ui-bare ${className}`, title: more || null }, h("span", {}, name), more && h("small", {}, more), iconButton("close", `Leave out ${name}`, () => { gone(); this.chipKey = ""; this.drawChips(); this.drawWrite(); }));
    this.chips.replaceChildren(...(about ? [chip(about.label, () => { if (this.editing) this.editing.context = null; else this.left = about.label; }, "about")] : []), ...(thing ? [chip(thing.label, () => { delete editing!.thing; }, "about")] : []),
      ...attached.map((a) => chip(a.name, () => { attached.splice(attached.indexOf(a), 1); }, a.error ? "wrong" : a.info ? "" : "going", a.error ?? (a.info ? size(a.size) : "Uploading"))));
    this.chips.hidden = !this.chips.childElementCount;
  }
  private drawWrite(): void {
    this.drawEdit(); this.drawVoice();
    const at = this.at!, { speaking } = this, some = !!this.words.value.trim() || this.attached.some((a) => a.info) || (speaking?.state === "on" && !speaking.live), going = this.attached.some((a) => !a.info && !a.error);
    this.form_.hidden = at.gone && !this.words.value; this.words.readOnly = at.gone;
    this.form_.classList.toggle("over", at.gone);
    this.words.placeholder = speaking ? (speaking.state === "on" && speaking.live ? "Say something" : "") : at.busy ? "Add something for the next answer" : this.getAttribute("placeholder") ?? "Write a message";
    this.words.style.height = "auto"; this.words.style.height = `${Math.min(this.words.scrollHeight, 200)}px`;
    if (this.stuck) this.log.scrollTop = this.log.scrollHeight; // the field may have taken some of its room
    this.halt.hidden = !at.busy;
    this.go.hidden = at.busy && !some;
    this.go.disabled = !some || going || at.gone || speaking?.state === "ends";
    const model = at.agent && at.pick.agent === at.agent.name && at.pick.model;
    const label = at.agent ? `${at.agent.label}${model ? ` · ${at.models.get(at.agent.name)?.models.find((m) => m.id === model)?.name ?? model}` : ""}` : "";
    if (this.picker.dataset.label !== label) { this.picker.dataset.label = label; fill(this.picker, h("span", {}, label), icon("down")); }
    this.picker.hidden = !label;
  }
  private send(): void {
    // What is being said goes along, so it waits for the last words. If there are none, it's only over.
    if (this.speaking) { const { chat, state } = this.speaking; if (state !== "ends") void this.spoken().then((some) => { if (some && this.client && this.now === chat) this.send(); }); return; }
    const at = this.at!, text = this.words.value.trim(), files = this.attached.flatMap((a) => a.info ?? []);
    if (at.gone || (!text && !files.length) || this.attached.some((a) => !a.info && !a.error)) return;
    const { editing } = this;
    at.send(text, files, this.given(), editing?.id, editing?.thing);
    this.chipKey = ""; this.stuck = true;
    if (editing) return this.unedit();
    this.words.value = ""; this.attached.length = 0;
    this.keepDraft(); this.draw();
  }

  // ---- Speaking ----

  /** What turns speech into words on the server's side. null: nothing. undefined: it isn't known yet. */
  private service: { label: string } | null | undefined;
  private speaking: Speaking | null = null;
  /** Why it didn't work. */
  private trouble = "";
  /** What comes of it: whether anything was said. */
  private heard: Promise<boolean> | null = null;
  private tick: ReturnType<typeof setTimeout> | undefined;
  /** Whether people can speak here and have answers read to them. A host can switch both off. */
  private get talks(): boolean { return this.getAttribute("voice") !== "off"; }
  private get language(): string { return navigator.language || "en-US"; }
  private asking: Promise<void> | null = null;
  private ask(): Promise<void> { const { client } = this; return this.asking ??= client!.speech().then((s) => { if (this.client === client) { this.service = s; this.draw(); } }, () => {}); }

  /** The button: starts to listen, or ends it. */
  private async speak(): Promise<void> {
    if (this.speaking) { if (this.speaking.act) await this.spoken(); else this.unspeak(); return; }
    const { words, at, now: chat } = this;
    if (!at || at.gone) return;
    this.mouth.stop(); this.trouble = "";
    const it: Speaking = this.speaking = { chat, act: null, live: false, where: "", state: "waits", since: 0, before: "", after: "" };
    const still = () => this.speaking === it;
    const fail = (why: string) => { if (still()) { this.speaking = null; this.trouble = why; this.draw(); } };
    this.draw();
    // Where the sound goes is never guessed: a host that has a service for it may not want it to go to a browser's maker.
    if (this.service === undefined) await this.ask();
    if (still() && this.service === undefined) { this.asking = null; await this.ask(); }
    if (!still()) return;
    if (this.service === undefined) return fail("There is no connection.");
    const { service, client } = this, languages = new Set(navigator.languages.map((l) => l.split("-")[0]));
    if (!service && !canHear()) return fail("This browser can't turn speech into words.");
    if (service && !canRecord()) return fail("This browser doesn't give this page a microphone.");
    const ear = service ? recordingEar(service.label, (wav, signal) => client!.transcribe(wav, languages.size === 1 ? this.language : null, signal)) : await ownEar(this.language, () => { if (still()) { it.state = "gets"; this.draw(); } });
    if (!still()) return;
    if (!ear) return fail("Your language is ready on this device now. Press the microphone again to speak.");
    if (ear.warns && !this.recall<string[]>("warned")?.includes(ear.warns)) {
      const yes = await confirm(this.whole, { title: "Speak instead of typing?", text: ear.warns, yes: "Go on", mild: true });
      if (!still()) return;
      if (!yes) { this.speaking = null; this.draw(); return; }
      this.remember("warned", [...this.recall<string[]>("warned") ?? [], ear.warns].slice(-10));
    }
    Object.assign(it, { live: ear.live, where: ear.where, before: words.value.slice(0, words.selectionStart), after: words.value.slice(words.selectionEnd) });
    const act = it.act = ear.listen({
      on: () => { if (still() && (it.state === "waits" || it.state === "gets")) { it.state = "on"; it.since = Date.now(); this.draw(); } },
      said: (said) => { if (still()) this.put(it, said); },
    });
    this.heard = act.words.then((said) => {
      if (!still()) { if (!it.live) this.add(chat, said); return false; } // recorded, and meanwhile somebody is elsewhere
      this.speaking = null;
      if (said) { if (it.live) this.put(it, said); else this.add(chat, said); } else if (it.since) this.trouble = "Nothing was heard.";
      this.draw();
      return !!said;
    }, (e: Error) => { fail(e.message); return false; });
    if (!matchMedia("(pointer: coarse)").matches) words.focus(); // so that Enter sends it. Under a finger that would bring up the keyboard
    this.draw();
  }
  /** Ends it, and gives back whether anything was said, once all of it is there. */
  private async spoken(): Promise<boolean> {
    const it = this.speaking;
    if (!it?.act) { this.unspeak(); return false; }
    it.state = "ends"; it.act.stop();
    this.draw();
    return this.heard!;
  }
  /** Ends it where something else begins. What is in the field already stays there, and what was recorded comes when it's ready. */
  private hush(): void {
    const it = this.speaking;
    if (!it) return;
    this.speaking = null;
    if (it.live || !it.act) it.act?.drop(); else it.act.stop();
    this.draw();
  }
  /** Takes back what was said. */
  private unspeak(): void {
    const it = this.speaking;
    this.speaking = null; this.trouble = "";
    it?.act?.drop();
    if (it?.live) { this.words.value = it.before + it.after; this.words.setSelectionRange(it.before.length, it.before.length); this.keepDraft(); }
    this.draw(); this.words.focus();
  }
  /** Shows what was said so far, in the place where the cursor was. */
  private put(it: Speaking, said: string): void {
    const { words } = this, upto = joined(it.before, said);
    words.value = joined(upto, it.after).slice(0, LIMITS.text);
    words.setSelectionRange(upto.length, upto.length);
    this.keepDraft(); this.drawWrite();
  }
  /** Puts something at the cursor, or at the end of what was being written in another chat. */
  private add(chat: string, said: string): void {
    if (!said || !this.client) return;
    if (chat === this.now) { const { words } = this; this.put({ before: words.value.slice(0, words.selectionStart), after: words.value.slice(words.selectionEnd) } as Speaking, said); return; }
    const editing = this.edits.get(chat);
    if (editing) editing.text = joined(editing.text, said); else if (!this.client.ready || this.client.get(chat)) this.remember(`draft:${chat}`, joined(this.recall<string>(`draft:${chat}`) ?? "", said));
  }
  private drawVoice(): void {
    const { speaking: it, trouble, at } = this;
    clearTimeout(this.tick);
    this.mic.hidden = !this.talks || !!at?.gone || !(this.service ? canRecord() : canHear());
    this.mic.setAttribute("aria-pressed", String(!!it));
    for (const [button, label] of [[this.mic, it ? "Stop listening" : "Speak"], [this.voiceEnd, it ? "Throw away what was said" : "Close"]] as const) if (button.title !== label) { button.title = label; button.setAttribute("aria-label", label); }
    this.mic.disabled = it?.state === "ends";
    this.voiceBar.hidden = !it && !trouble;
    this.voiceBar.className = `editbar voicebar ${it?.state ?? "trouble"}`;
    const says = it ? { waits: "One moment", gets: "Getting your language for this device", on: "Listening", ends: "Turning it into words" }[it.state] : trouble, note = it ? it.state === "gets" ? "That happens once. Then what you say stays here." : it.where : "";
    if (this.voiceSays.textContent !== says) this.voiceSays.textContent = says;
    if (this.voiceNote.textContent !== note) this.voiceNote.textContent = note;
    this.voiceNote.hidden = !note;
    const seconds = it?.state === "on" ? Math.floor((Date.now() - it.since) / 1000) : -1;
    this.clock.textContent = seconds < 0 ? "" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    if (seconds >= 0) this.tick = setTimeout(() => this.drawVoice(), 1000 - ((Date.now() - it!.since) % 1000));
  }

  private models(): { id: string; name: string; about?: string }[] { const { at } = this; return (at?.agent && at.models.get(at.agent.name)?.models) ?? []; }
  /** Who can answer, and with which model. */
  private pickable(): Items {
    const at = this.at!, { agent } = at;
    if (!agent) return [];
    const known = at.models.get(agent.name), own = at.pick.agent === agent.name ? at.pick.model : null;
    return [
      ...(at.agents.length > 1 ? ["Who answers", ...at.agents.map((a) => ({ label: a.label, checked: a.name === agent.name, run: () => at.choose({ agent: a.name, model: null }) }))] : []),
      "Model", ...(known?.models.some((m) => m.id === "default") ? [] : [{ label: "Its own choice", checked: !own, run: () => at.choose({ agent: agent.name, model: null }) }]),
      ...(known ? known.problem ? [known.problem] : known.models.map((m) => ({ label: m.name, about: m.about, checked: m.id === (own ?? "default"), run: () => at.choose({ agent: agent.name, model: m.id }) })) : ["Looking for models"])];
  }
  /** Asks which models there are, and shows them in the open menu when that is known. */
  private learn(): void {
    const at = this.at!, name = at.agent?.name;
    if (!name || at.models.has(name)) return;
    at.askModels(name);
    const stop = at.watch(() => { if (!this.choices.menu.open) return stop(); if (at.models.has(name)) { stop(); this.choices.again(); } });
  }

  // ---- Keeping, in this browser ----

  private key(name: string): string { return `chat-box:${this.getAttribute("src") ?? "/chat"}:${name}`; }
  private recall<T>(name: string): T | undefined { try { return JSON.parse(localStorage.getItem(this.key(name)) ?? "null") ?? undefined; } catch { return undefined; } }
  private remember(name: string, value: unknown): void { try { if (value === undefined || value === "") localStorage.removeItem(this.key(name)); else localStorage.setItem(this.key(name), JSON.stringify(value)); } catch { /* a page may not be allowed to */ } }
  private keepDraft(): void { if (this.editing) this.editing.text = this.words.value; else this.remember(`draft:${this.now}`, this.words.value); }

  private resizing(): void {
    const to = (width: number) => {
      const w = Math.round(Math.max(WIDTH.min, Math.min(width, innerWidth * 0.9)));
      this.panel.style.setProperty("--width", `${w}px`);
      this.remember("place", { ...this.recall<object>("place"), width: w });
    };
    this.edge.addEventListener("pointerdown", (e) => {
      e.preventDefault(); this.edge.setPointerCapture(e.pointerId);
      const right = this.panel.getBoundingClientRect().right, move = (e: PointerEvent) => to(right - e.clientX);
      this.edge.addEventListener("pointermove", move);
      this.edge.addEventListener("lostpointercapture", () => this.edge.removeEventListener("pointermove", move), { once: true });
    });
    this.edge.addEventListener("dblclick", () => to(WIDTH.first));
    this.edge.addEventListener("keydown", (e) => { const by = { ArrowLeft: 24, ArrowRight: -24 }[e.key]; if (by) { e.preventDefault(); to(this.panel.clientWidth + by); } });
  }
}

/** Steps that follow each other are one thing to look at. */
function grouped(parts: Part[]): Part[][] {
  const all: Part[][] = [];
  for (const part of parts) if (part.type === "step" && all.at(-1)?.[0]?.type === "step") all.at(-1)!.push(part); else all.push([part]);
  return all;
}
/** In the next frame, or a little later if none comes: browsers stop giving frames to a window that is covered by another one. Gives back what takes it back. */
function soon(run: () => void): () => void {
  const stop = () => { cancelAnimationFrame(frame); clearTimeout(timer); }, go = () => { stop(); run(); };
  const frame = requestAnimationFrame(go), timer = setTimeout(go, 200);
  return stop;
}
/** A few names, and how many more there are. */
const listed = (names: string[]): string => (names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));
function listen(on: EventTarget, name: string, f: () => void): () => void { on.addEventListener(name, f); return () => on.removeEventListener(name, f); }
type Span = Use["spans"][number];
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
/** When something will be, for the person who reads it. */
const when = (at: number) => (at - Date.now() < 24 * 3600_000 ? `at ${clock(at)}` : `on ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long" })} at ${clock(at)}`);
/** Which time a span is. Days begin by UTC, so here that is often not at midnight. */
const since = ({ per, starts }: Span) => (per === "month" ? `in ${new Date(starts).toLocaleDateString(undefined, { month: "long", timeZone: "UTC" })}` : per === "day" && new Date(starts).getHours() + new Date(starts).getMinutes() === 0 ? "today" : `since ${clock(starts)}`);
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

if (!customElements.get("chat-box")) customElements.define("chat-box", ChatBox);
