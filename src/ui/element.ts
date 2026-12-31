// <chat-box>: the chat in a page. One element, three forms: floating over the page, a sidebar beside it, or filling the
// place it is in. It draws into a shadow of its own, so the page's styles and its styles don't reach each other.
import type { ChatInfo, FileInfo, Hit, Message, Part } from "../protocol";
import { LIMITS } from "../protocol";
import { has, wordsOf } from "../words";
import css from "./chat.css";
import { ChatClient } from "./client";
import type { OpenChat } from "./client";
import { confirm, fill, h, icon, iconButton, menu } from "./kit";
import type { Item } from "./kit";
import { copy, show } from "./markdown";

export type Form = "floating" | "sidebar" | "page";
export interface Context { /** What people see, such as a title. */ label: string; /** What the agent gets with it. */ text: string }
export interface Suggestion { label: string; text?: string }
export interface HostEvent { chat: string; name: string; detail: unknown }

interface Attachment { key: string; name: string; size: number; info?: FileInfo; error?: string }
const FORMS: Form[] = ["floating", "sidebar", "page"];
const WIDTH = { min: 320, first: 640 };

const sheet = new CSSStyleSheet();
sheet.replaceSync(css);

export class ChatBox extends HTMLElement {
  static observedAttributes = ["src", "form", "open", "chat", "theme", "heading"];
  /** Gives a pass for each connection, for a host that doesn't use cookies. Set it before the element is in the page. */
  pass: (() => Promise<string> | string) | undefined;
  /** What is open or selected in the page. Asked before each message. People see its label, and can leave it out. */
  context: (() => Context | null) | null = null;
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
  private shown = new Map<string, { el: HTMLElement; blocks: HTMLElement[]; keys: string[]; state: string }>();
  private stuck = true;
  /** Opened just now, so the next drawing puts the cursor where one writes. */
  private wanting = false;
  private frame = 0;
  private ends: (() => void)[] = [];
  private unwatch: (() => void) | null = null;

  private launcher = h("button", { type: "button", className: "launcher", onclick: () => { this.open = !this.open; } }, icon("chat"), h("span", { className: "count", hidden: true }));
  private seek = h("input", { type: "search", placeholder: "Search", ariaLabel: "Search all chats", maxLength: LIMITS.find, autocomplete: "off" });
  private entries = h("div", { className: "entries" });
  private listTitle = h("h2");
  private list = h("nav", { className: "list", ariaLabel: "Chats" },
    h("header", {}, this.listTitle, h("span", { className: "gap" }), iconButton("plus", "New chat", () => this.create()), iconButton("close", "Back to the chat", () => { this.listing = false; this.draw(); }, "back")),
    h("label", { className: "seek" }, icon("search"), this.seek), this.entries);
  private head = h("header", { className: "head" });
  private log = h("div", { className: "log", role: "log", tabIndex: 0, ariaLabel: "Messages" });
  private doing = h("p", { className: "doing", hidden: true });
  private resting = h("p", { className: "resting", hidden: true, textContent: "Something has come in. This chat goes on with it when you write." });
  private latest = iconButton("down", "To the newest message", () => { this.stuck = true; this.log.scrollTo({ top: this.log.scrollHeight, behavior: "smooth" }); }, "latest");
  private chips = h("div", { className: "chips", hidden: true });
  private words = h("textarea", { rows: 1, ariaLabel: "Message", maxLength: LIMITS.text });
  private picker = h("button", { type: "button", className: "quiet picker", ariaHasPopup: "menu", onclick: () => this.drawPicker() });
  private go = iconButton("send", "Send", () => this.send(), "go");
  private halt = iconButton("stop", "Stop", () => this.at?.stop(), "go halt");
  private input = h("input", { type: "file", multiple: true, hidden: true, onchange: () => { this.attach([...this.input.files ?? []]); this.input.value = ""; } });
  private form_ = h("form", { className: "write", onsubmit: (e: Event) => { e.preventDefault(); this.send(); } }, this.chips, this.words,
    h("div", { className: "row" }, iconButton("clip", "Add files", () => this.input.click()), this.picker, h("span", { className: "gap" }), this.halt, this.go), this.input);
  private offline = h("p", { className: "offline", role: "status", hidden: true, textContent: "No connection. What you write is sent when it's back." });
  private talk = h("div", { className: "talk" }, this.head, h("div", { className: "scroll" }, this.log, this.latest), this.offline, this.form_);
  private edge = h("div", { className: "edge", role: "separator", ariaOrientation: "vertical", ariaLabel: "Width of the chat", tabIndex: 0 });
  private panel = h("section", { className: "panel", ariaLabel: "Chat" }, this.edge, this.list, this.talk);

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [sheet];
    root.append(this.panel, this.launcher);
    this.log.addEventListener("scroll", () => {
      this.stuck = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 60;
      this.latest.classList.toggle("on", !this.stuck);
      if (this.stuck) this.seen();
      if (this.log.scrollTop < 200) this.at?.older();
    }, { passive: true });
    this.words.addEventListener("input", () => { this.keepDraft(); this.drawWrite(); });
    this.words.addEventListener("focus", () => this.drawChips());
    this.words.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.send(); } });
    this.words.addEventListener("paste", (e) => { const files = [...e.clipboardData?.files ?? []]; if (files.length) { e.preventDefault(); this.attach(files); } });
    this.seek.addEventListener("input", () => this.look());
    this.seek.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.seek.value) { e.preventDefault(); this.seek.value = ""; this.look(); }
      if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); this.entries.querySelector("button")?.focus(); }
    });
    this.entries.addEventListener("keydown", (e) => {
      const by = { ArrowDown: 1, ArrowUp: -1 }[e.key], all = [...this.entries.querySelectorAll("button")], at = all.indexOf(this.shadowRoot!.activeElement as HTMLButtonElement);
      if (!by || at < 0) return;
      e.preventDefault();
      if (at + by < 0) this.seek.focus(); else all[at + by]?.focus();
    });
    this.panel.addEventListener("dragover", (e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); this.panel.classList.add("drop"); } });
    this.panel.addEventListener("dragleave", (e) => { if (!this.panel.contains(e.relatedTarget as Node)) this.panel.classList.remove("drop"); });
    this.panel.addEventListener("drop", (e) => { e.preventDefault(); this.panel.classList.remove("drop"); this.attach([...e.dataTransfer?.files ?? []]); });
    this.panel.addEventListener("keydown", (e) => { if (e.key === "Escape" && this.form === "floating" && !e.defaultPrevented) { this.open = false; this.launcher.focus(); } });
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
    this.client.ongone = (id) => { this.remember(`draft:${id}`, undefined); this.files.delete(id); this.hits = this.hits?.filter((hit) => hit.chat !== id) ?? null; };
    this.ends = [() => clearTimeout(this.typing), this.client.watch(() => this.draw()), listen(document, "visibilitychange", () => this.seen()), () => cancelAnimationFrame(this.frame)];
    const wide = new ResizeObserver(() => { this.panel.classList.toggle("wide", this.panel.clientWidth >= 600); if (this.stuck) this.log.scrollTop = this.log.scrollHeight; });
    wide.observe(this.panel);
    this.ends.push(() => wide.disconnect());
    this.enter(this.getAttribute("chat") ?? kept.chat ?? "main");
    this.draw();
  }
  disconnectedCallback(): void {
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
      if (this.open) { this.stuck = true; this.wanting = true; }
      this.dispatchEvent(new CustomEvent("chat-toggle", { detail: { open: this.open, form: this.form }, bubbles: true, composed: true }));
    }
    this.draw();
  }

  /** Shows a chat. */
  private enter(id: string): void {
    if (this.at?.id === id) { this.listing = false; this.draw(); return; }
    const before = this.at?.id;
    this.unwatch?.();
    this.now = id; this.at = this.client!.chat(id);
    if (before) this.client!.leave(before);
    this.unwatch = this.at.watch(() => this.draw());
    this.listing = false; this.stuck = true; this.left = null; this.target = null;
    this.shown.clear(); this.log.replaceChildren();
    this.words.value = this.recall<string>(`draft:${id}`) ?? "";
    this.remember("place", { ...this.recall<object>("place"), chat: id });
    if (this.open && this.shadowRoot!.activeElement) this.words.focus();
    this.draw();
  }

  // ---- Drawing. Everything is drawn from what the client knows, at most once a frame. ----

  private draw(): void { this.frame ||= requestAnimationFrame(() => { this.frame = 0; if (this.client) this.drawNow(); }); }
  private drawNow(): void {
    const { client, at, open, form } = this;
    if (!client || !at) return;
    const count = client.unread;
    this.launcher.hidden = form === "page" || (form === "sidebar" && open);
    this.launcher.setAttribute("aria-label", count ? `Chat, ${count} with something new` : "Chat");
    this.launcher.setAttribute("aria-expanded", String(open));
    this.launcher.firstElementChild!.replaceWith(icon(open ? "chevron" : "chat"));
    const badge = this.launcher.querySelector<HTMLElement>(".count")!;
    badge.hidden = open || !count; badge.textContent = String(count);
    this.panel.inert = !open;
    // A chat that went away, or was never there.
    if (client.ready && client.chats.length && !client.get(at.id) && !this.making.has(at.id) && !at.gone) { this.enter("main"); return; }
    if (!open) return;
    if (this.wanting) { this.wanting = false; this.words.focus(); }
    this.panel.classList.toggle("listing", this.listing);
    this.offline.hidden = at.live || !at.ready || at.gone;
    this.drawList(); this.drawHead(); this.drawLog(); this.drawWrite(); this.drawChips(); this.seen();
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
        others.length ? h("ul", {}, ...others.map((c) => h("li", {}, this.entry(c)))) : h("p", { className: "none", textContent: "Chats you start, and those that Main starts for you, are listed here." }),
        away.length ? h("details", { open: !folded }, h("summary", { textContent: `Archived (${away.length})` }), h("ul", {}, ...away.map((c) => h("li", {}, this.entry(c))))) : null);
    }
    if (focused) this.entries.querySelector<HTMLElement>(focused)?.focus();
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
      names.length ? h("ul", { className: "names" }, ...names.map((c) => h("li", {}, this.entry(c)))) : null,
      hits?.length ? h("ul", { ariaLabel: "Messages" }, ...hits.map((hit) => h("li", {}, this.hit(hit)))) : null,
      says ? h("p", { className: "none", role: "status", textContent: says }) : null);
  }
  private hit(hit: Hit): HTMLElement {
    const chat = this.client!.get(hit.chat), who = hit.from.kind === "person" ? "" : `${hit.from.name}: `;
    const button = h("button", { type: "button", className: "entry hit", onclick: () => { this.enter(hit.chat); this.listing = false; this.stuck = false; this.target = hit; this.draw(); } },
      h("b", { textContent: `${chat?.name ?? ""}${chat?.archived ? " (archived)" : ""}` }), h("time", { textContent: ago(hit.at) }),
      h("small", {}, who, ...hit.text.map((t, i) => (i % 2 ? h("mark", { textContent: t }) : t))));
    button.dataset.hit = hit.message;
    return button;
  }
  /** The message to show, once it's here. */
  private target: Hit | null = null;
  private reach(at: OpenChat): void {
    const { target, log } = this;
    if (!target || !at.ready) return;
    const el = this.shown.get(target.message)?.el;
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
    const button = h("button", { type: "button", className: `entry ${chat.state}${fresh ? " fresh" : ""}${chat.main ? " main" : ""}`, onclick: () => { this.enter(chat.id); this.listing = false; } },
      h("i", { title: says }), h("span", { className: "what" }, h("b", { textContent: chat.name }), h("small", { textContent: says || chat.last || "Nothing said yet" })), h("time", { textContent: chat.seq ? ago(chat.at) : "" }));
    button.dataset.chat = chat.id;
    if (chat.id === this.now) button.setAttribute("aria-current", "true");
    if (!chat.main) button.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const open = () => { menu(button, this.acts(chat)); };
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
    while (await confirm(this.shadowRoot!, { title: `Delete “${chat.name}”?`, text, yes: "Delete" })) {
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
    if (chat.id !== this.now) this.enter(chat.id);
    const input = h("input", { value: chat.name, maxLength: LIMITS.name, ariaLabel: "Name of the chat", className: "rename" });
    let over = false;
    const done = (keep: boolean) => { if (over) return; over = true; if (keep && input.value.trim()) this.client?.rename(chat.id, input.value); input.remove(); this.headKey = ""; this.draw(); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") { e.stopPropagation(); done(false); } });
    input.addEventListener("blur", () => done(true));
    // Once the header shows this chat, the field takes the place of its name.
    requestAnimationFrame(() => requestAnimationFrame(() => { this.head.querySelector(".title")?.replaceWith(input); input.select(); input.focus(); }));
  }

  private headKey = "";
  private drawHead(): void {
    const chat = this.client!.get(this.now), { form } = this, count = this.client!.chats.filter((c) => !c.archived && c.id !== this.now && c.seq > c.read && c.state !== "working").length;
    const { acts, gone } = this.at!, sets = !!chat?.main && acts.on !== null;
    const key = JSON.stringify([chat?.name, chat?.main, chat?.archived, form, count, this.listing, sets, gone]);
    if (key === this.headKey || this.head.querySelector("input")) return;
    this.headKey = key;
    const all = iconButton("list", count ? `All chats, ${count} with something new` : "All chats", () => { this.listing = !this.listing; this.draw(); }, `all${count ? " fresh" : ""}`);
    const title: HTMLButtonElement = h("button", { type: "button", className: "title quiet", ariaHasPopup: "menu", disabled: !chat || (chat.main && !sets), onclick: () => { const now = this.client?.get(this.now); if (now) menu(title, now.main ? this.setting() : this.acts(now)); } }, h("span", { textContent: gone ? "Deleted" : chat?.name ?? "" }), chat && (!chat.main || sets) && icon("chevron"));
    this.head.replaceChildren(...[all, title, h("span", { className: "gap" }),
      iconButton("plus", "New chat", () => this.create(), "new"),
      form !== "page" && iconButton(form === "floating" ? "side" : "float", form === "floating" ? "Show as a sidebar" : "Show as a floating window", () => { this.form = form === "floating" ? "sidebar" : "floating"; }),
      form !== "page" && iconButton("close", "Close", () => { this.open = false; this.launcher.focus(); })].filter((e): e is HTMLElement => !!e));
  }

  private drawLog(): void {
    const { log } = this, at = this.at!, tall = log.scrollHeight, top = log.scrollTop, first = this.shown.keys().next().value;
    const waiting: Message[] = at.unsent.map((u) => ({ id: u.id, seq: Infinity, at: Date.now(), from: { kind: "person", name: "" }, state: "queued", parts: [...(u.context ? [{ type: "context" as const, ...u.context }] : []), ...u.files.map((f) => ({ type: "file" as const, ...f })), ...(u.text ? [{ type: "text" as const, text: u.text }] : [])] }));
    const all = [...at.messages, ...waiting], ids = new Set(all.map((m) => m.id));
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
    if (log.lastChild !== this.resting) log.append(this.doing, this.resting);
    if ((at.ready || at.gone) && !all.length) log.prepend(this.empty(at));
    // Older messages come in above, and what one was reading stays where it is.
    if (this.stuck) log.scrollTop = log.scrollHeight; else if (first && all[0] && all[0].id !== first && this.shown.has(first) && top < 400) log.scrollTop = top + log.scrollHeight - tall;
    this.reach(at);
  }
  private empty(at: OpenChat): HTMLElement {
    if (at.gone) return h("div", { className: "empty" }, h("h3", { textContent: "This chat was deleted" }), h("p", { textContent: this.words.value ? "What you were writing is still below, so you can copy it." : "Somebody deleted it while it was open here." }),
      h("div", { className: "options" }, h("button", { type: "button", textContent: "Go to Main", onclick: () => this.enter("main") })));
    if (at.needs.length) return h("div", { className: "empty" }, h("h3", { textContent: "Nobody can answer here yet" }), h("ul", {}, ...at.needs.map((n) => h("li", { textContent: n }))));
    const main = this.client!.get(this.now)?.main;
    return h("div", { className: "empty" }, h("h3", { textContent: main ? "What should happen?" : "A chat of its own" }),
      h("p", { textContent: main ? "This chat can start others and keep an eye on them. Ask for something, or for several things at once." : "It knows only what is said in it." }),
      main && this.suggestions.length > 0 && h("div", { className: "options" }, ...this.suggestions.map((s) => { const { label, text = label } = typeof s === "string" ? { label: s } : s; return h("button", { type: "button", textContent: label, onclick: () => { at.send(text, [], this.given()); this.stuck = true; } }); })));
  }

  private drawMessage(message: Message, at: OpenChat, last: boolean): HTMLElement {
    const { from, state } = message;
    let kept = this.shown.get(message.id);
    if (!kept) { kept = { el: h("article"), blocks: [], keys: [], state: "" }; kept.el.append(h("div", { className: "parts" })); this.shown.set(message.id, kept); }
    const { el, blocks, keys } = kept, parts = el.firstElementChild!;
    el.className = `${from.kind} ${state}${message.alone ? " alone" : ""}${el.classList.contains("found") ? " found" : ""}`;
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
    const foot = JSON.stringify([state, message.error, last, from.name, at.agents.length]);
    if (kept.state !== foot) {
      kept.state = foot;
      while (el.childElementCount > 1) el.lastChild!.remove();
      if (from.kind === "chat") el.prepend(parts), el.insertBefore(h("p", { className: "who", textContent: `From ${from.name}` }), null);
      if (message.alone) el.append(h("p", { className: "who", textContent: "On its own, after another chat was done" }));
      const says = { queued: at.busy ? "Goes along with the next answer" : "", stopped: "Stopped", cut: "The server went away in the middle of this.", failed: message.error ?? (from.kind === "chat" ? "" : "It didn't work."), done: "", working: "" }[state];
      const text = message.parts.flatMap((p) => (p.type === "text" ? p.text : [])).join("\n\n").trim();
      if (says || (from.kind === "agent" && state === "done" && text)) {
        const copying = h("button", { type: "button", className: "quiet", title: "Copy as Markdown", onclick: () => void copy(text, copying) }, icon("copy"), "Copy");
        el.append(h("footer", {}, says && h("span", { className: state === "failed" || state === "cut" ? "bad" : "", textContent: says }),
          from.kind === "agent" && last && ["failed", "stopped", "cut"].includes(state) && h("button", { type: "button", className: "quiet", onclick: () => { this.stuck = true; at.retry(); } }, icon("again"), "Try again"),
          from.kind === "agent" && state === "done" && text && copying));
      }
    }
    return el;
  }

  /** Whether a chat that something refers to is gone. */
  private lost(id: string): boolean { return this.client!.ready && !this.client!.get(id); }
  private drawPart(group: Part[], message: Message, at: OpenChat, before?: HTMLElement): HTMLElement {
    const part = group[0]!;
    switch (part.type) {
      case "text": {
        if (message.from.kind === "person") return h("div", { className: "words", textContent: part.text });
        const el = h("div", { className: "words md" });
        show(el, part.text);
        return el;
      }
      case "context": return h("p", { className: "about", title: part.text.slice(0, 500) }, icon("file"), h("span", { textContent: part.label }));
      case "file": return this.drawFile(part, at);
      case "chat": return this.lost(part.chat) ? h("p", { className: "to-chat lost" }, icon("chat"), h("span", { textContent: part.name }), h("small", { textContent: "Deleted" })) : h("button", { type: "button", className: "to-chat", onclick: () => this.enter(part.chat) }, icon("chat"), h("span", { textContent: part.name }), icon("chevron"));
      case "question": {
        const open = message.state === "working" && part.answer === undefined, el = h("div", { className: `question${open ? " open" : ""}` }), text = h("div", { className: "md" });
        show(text, part.text);
        el.append(text);
        if (part.answer !== undefined) el.append(h("p", { className: "answer" }, icon("check"), h("span", { textContent: part.answer })));
        else if (!open) el.append(h("p", { className: "answer", textContent: "Not answered" }));
        else {
          if (part.options.length) el.append(h("div", { className: "options" }, ...part.options.map((o) => h("button", { type: "button", textContent: o, onclick: () => at.answer(part.id, o) }))));
          if (part.free) { const own = h("input", { placeholder: "Your answer", ariaLabel: "Your answer" }); el.append(h("form", { onsubmit: (e: Event) => { e.preventDefault(); if (own.value.trim()) at.answer(part.id, own.value); } }, own, h("button", { textContent: "Answer" }))); }
        }
        return el;
      }
      case "step": {
        const steps = group as Extract<Part, { type: "step" }>[], going = steps.some((s) => s.state === "running"), wrong = steps.filter((s) => s.state === "failed").length;
        const about = steps.length === 1 ? steps[0]!.title : `${steps.at(-1)!.title}, and ${steps.length - 1} more`;
        return h("details", { className: `steps${going ? " going" : ""}`, open: (before as HTMLDetailsElement | undefined)?.open ?? false }, h("summary", {}, icon("chevron"), h("span", { textContent: about }), wrong > 0 && h("em", { textContent: wrong === 1 ? "1 didn't work" : `${wrong} didn't work` })),
          h("ol", {}, ...steps.map((s) => h("li", { className: s.state }, s.state === "failed" ? icon("cross") : s.state === "done" ? icon("check") : h("i"), h("div", {}, h("b", { textContent: s.title }), s.detail && h("pre", { textContent: s.detail }))))));
      }
    }
  }
  private drawFile(file: FileInfo, at: OpenChat): HTMLElement {
    const el = h("button", { type: "button", className: "file", title: `Save ${file.name}`, onclick: async () => {
      const blob = await at.download(file.id).catch(() => null);
      if (!blob) { el.classList.add("bad"); return; }
      const url = URL.createObjectURL(blob);
      h("a", { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } }, icon("file"), h("span", {}, h("b", { textContent: file.name }), h("small", { textContent: size(file.size) })));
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

  private get attached(): Attachment[] { let all = this.files.get(this.now); if (!all) this.files.set(this.now, all = []); return all; }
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
  /** What the page has open, unless somebody has left it out. */
  private given(): Context | null {
    let now: Context | null = null;
    try { now = this.context?.() ?? null; } catch (e) { console.error(e); }
    return now && now.label !== this.left ? { label: String(now.label), text: String(now.text) } : null;
  }
  private chipKey = "";
  private drawChips(): void {
    const about = this.given(), { attached } = this, key = JSON.stringify([about?.label, attached]);
    if (key === this.chipKey) return;
    this.chipKey = key;
    const chip = (name: string, gone: () => void, className = "", more = "") => h("span", { className: `chip ${className}`, title: more }, h("span", { textContent: name }), more && h("small", { textContent: more }), iconButton("close", `Leave out ${name}`, () => { gone(); this.chipKey = ""; this.drawChips(); this.drawWrite(); }));
    this.chips.replaceChildren(...(about ? [chip(about.label, () => { this.left = about.label; }, "about")] : []),
      ...attached.map((a) => chip(a.name, () => { attached.splice(attached.indexOf(a), 1); }, a.error ? "bad" : a.info ? "" : "going", a.error ?? (a.info ? size(a.size) : "Uploading"))));
    this.chips.hidden = !this.chips.childElementCount;
  }
  private drawWrite(): void {
    const at = this.at!, some = !!this.words.value.trim() || this.attached.some((a) => a.info), going = this.attached.some((a) => !a.info && !a.error);
    this.form_.hidden = at.gone && !this.words.value; this.words.readOnly = at.gone;
    this.form_.classList.toggle("over", at.gone);
    this.words.placeholder = at.busy ? "Add something for the next answer" : this.getAttribute("placeholder") ?? "Write a message";
    this.words.style.height = "auto"; this.words.style.height = `${Math.min(this.words.scrollHeight, 200)}px`;
    this.halt.hidden = !at.busy;
    this.go.hidden = at.busy && !some;
    this.go.disabled = !some || going || at.gone;
    const model = at.agent && at.pick.agent === at.agent.name && at.pick.model;
    const label = at.agent ? `${at.agent.label}${model ? ` · ${at.models.get(at.agent.name)?.models.find((m) => m.id === model)?.name ?? model}` : ""}` : "";
    if (this.picker.dataset.label !== label) { this.picker.dataset.label = label; this.picker.replaceChildren(h("span", { textContent: label }), icon("chevron")); }
    this.picker.hidden = !label;
  }
  private send(): void {
    const at = this.at!, text = this.words.value.trim(), files = this.attached.flatMap((a) => a.info ?? []);
    if (at.gone || (!text && !files.length) || this.attached.some((a) => !a.info && !a.error)) return;
    at.send(text, files, this.given());
    this.words.value = ""; this.attached.length = 0; this.chipKey = ""; this.stuck = true;
    this.keepDraft(); this.draw();
  }
  private drawPicker(): void {
    const at = this.at!, { agent } = at;
    if (!agent) return;
    const items = (): (Item | string)[] => {
      const known = at.models.get(agent.name), own = at.pick.agent === agent.name ? at.pick.model : null;
      return [
        ...(at.agents.length > 1 ? ["Who answers", ...at.agents.map((a) => ({ label: a.label, checked: a.name === agent.name, run: () => at.choose({ agent: a.name, model: null }) }))] : []),
        "Model", ...(known?.models.some((m) => m.id === "default") ? [] : [{ label: "Its own choice", checked: !own, run: () => at.choose({ agent: agent.name, model: null }) }]),
        ...(known ? known.problem ? [known.problem] : known.models.map((m) => ({ label: m.name, about: m.about, checked: m.id === (own ?? "default"), run: () => at.choose({ agent: agent.name, model: m.id }) })) : ["Looking for models"])];
    };
    const open = () => menu(this.picker, items(), { up: true, filter: (at.models.get(agent.name)?.models.length ?? 0) > 12 });
    let pop = open();
    if (at.models.has(agent.name)) return;
    at.askModels(agent.name);
    const stop = at.watch(() => { if (!pop.isConnected) return stop(); if (!at.models.has(agent.name)) return; stop(); pop.remove(); pop = open(); });
  }

  // ---- Keeping, in this browser ----

  private key(name: string): string { return `chat-box:${this.getAttribute("src") ?? "/chat"}:${name}`; }
  private recall<T>(name: string): T | undefined { try { return JSON.parse(localStorage.getItem(this.key(name)) ?? "null") ?? undefined; } catch { return undefined; } }
  private remember(name: string, value: unknown): void { try { if (value === undefined || value === "") localStorage.removeItem(this.key(name)); else localStorage.setItem(this.key(name), JSON.stringify(value)); } catch { /* a page may not be allowed to */ } }
  private keepDraft(): void { this.remember(`draft:${this.now}`, this.words.value); }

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
function listen(on: EventTarget, name: string, f: () => void): () => void { on.addEventListener(name, f); return () => on.removeEventListener(name, f); }
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

if (!customElements.get("chat-box")) customElements.define("chat-box", ChatBox);
