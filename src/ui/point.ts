// Changing something in place: one points at a thing in the page, says what one wants there, and sees it happen there.
// The page says what its things are and where, and that is all this knows of it. What one says goes to the chat on show,
// like anything else that is said in it, and the page's own tools do the work.
//
// All of it is drawn in a layer of its own at the end of the page, because the chat may be closed, or be in a part of the
// page that is hidden. What a thing is called and what it says is the page's content, so it's only ever shown as text.
import type { Message, Part } from "../protocol";
import { unmarked } from "../words";
import { question } from "./ask";
import type { OpenChat } from "./client";
import { dress, fill, h, icon, iconButton, mark, tokenNames } from "./kit";

/** A rectangle in the window, or in what the thing is `inside`. */
export interface Place { x: number; y: number; width: number; height: number }
/** Something in the page that can be pointed at, such as a paragraph, a shape or a table. */
export interface Thing {
  /** What the page and its tools call it. It has to stay the same when the thing changes. */
  id: string;
  /** What people call it, such as its first words. */
  label: string;
  /** What it says now, with whatever an agent needs to find and change it. When this is another text, it has changed. */
  text: string;
  /** The element that it is, or where it is when it's no element of this page. */
  at: Element | Place;
  /** The element that `at` is counted from, such as a frame with a page of its own. Nothing shows outside of it. */
  inside?: Element;
  /** The id of the thing that this is a part of, such as the table of a cell. */
  of?: string;
  /** Brings it into view, where that takes more than scrolling to an element. */
  show?(): void;
}

/** What this needs from the chat. */
export interface Around {
  /** What there is in the page. null: it has nothing to point at. */
  things(): Thing[] | Promise<Thing[]> | null;
  /** The chat that answers. */
  chat(): OpenChat;
  /** Says it there, with what the page has open. Gives back the message's id. */
  say(text: string, thing: { id: string; label: string; text: string }): string;
  /** Opens a chat at one of its messages. */
  reveal(chat: OpenChat, message: Message): void;
  /** Nothing is going on in it any more. */
  done(chat: OpenChat): void;
  read(chat: OpenChat, message: Message): void;
}

/** Something that was said about a thing, until what came of it has been seen. */
interface Going { id: string; chat: OpenChat; thing: Thing; changed: boolean; el: HTMLElement; ring: HTMLElement; /** What is drawn in it. */ key: string; known: boolean; seen: boolean; unwatch(): void; timer?: ReturnType<typeof setTimeout> }

/** How often the things are asked for while something is on show. */
const AGAIN_MS = 300;
/** How long the mouse rests on a thing until the sign shows. */
const REST_MS = 140;
/** How long something that is done stays when one has seen it change. */
const STAYS_MS = 4500;
const SIGN = 26, GAP = 8;
/** From this width on a thing counts as a line or a paragraph, and what is said about it can stand beside it. */
const WIDE = 200;
const WAYS: Record<string, 1 | -1 | "in" | "out"> = { ArrowDown: 1, ArrowUp: -1, ArrowRight: "in", ArrowLeft: "out" };

export class Pointing {
  private things: Thing[] = [];
  private asked = 0;
  /** How long until they are asked for again. A page with very many of them gets more time. */
  private every = AGAIN_MS;
  private asking: Promise<boolean> | null = null;
  /** Whether somebody is pointing, and at what. */
  private on = false;
  private now: Thing | null = null;
  /** What the mouse is over. In the page the sign goes there, and while one points a frame. */
  private over: Thing | null = null;
  private mouse: { x: number; y: number } | null = null;
  private resting: ReturnType<typeof setTimeout> | undefined;
  private going: Going[] = [];
  /** What was written and not sent, by thing. */
  private drafts = new Map<string, string>();
  /** Where the keyboard was before. */
  private back: HTMLElement | null = null;
  private frame = 0;
  private ends: (() => void)[] = [];

  private cover = h("div", { class: "cover", hidden: true });
  private ring = h("div", { class: "ring", hidden: true });
  private hoverRing = h("div", { class: "ring over", hidden: true });
  private sign = h("button", { type: "button", class: "sign ui-button ui-only", tabindex: -1, title: "Change this", "aria-label": "Change this", hidden: true, onclick: () => { const { over } = this; if (over) void this.begin(over); } }, mark());
  private hint = h("div", { class: "hint ui-card", role: "group", "aria-label": "Point at what should change", tabindex: -1, hidden: true }, mark(), h("span", {}, "Press what should change", h("span", { class: "keys" }, ", or go there with the arrow keys")), iconButton("close", "Don't change anything", () => this.end()));
  private called = h("span", { class: "called", "aria-live": "polite" });
  private whole = h("button", { type: "button", class: "ui-button ui-plain whole-of", hidden: true, onclick: () => this.go("out") });
  private words = h("textarea", { rows: 1, placeholder: "What should change here?", maxlength: 100_000 });
  private sends = h("button", { class: "ui-button ui-main ui-only", title: "Send", "aria-label": "Send" }, icon("send"));
  private card = h("form", { class: "card write", hidden: true, onsubmit: (e: Event) => { e.preventDefault(); this.send(); } },
    h("header", {}, mark(), this.whole, this.called, iconButton("close", "Don't change it", () => this.end())),
    h("div", { class: "line" }, this.words, this.sends));
  private layer = h("div", { class: "ui whole" }, this.cover, this.hoverRing, this.ring, this.sign, this.hint, this.card);
  /** What is at the end of the page. It takes the chat's colors, wherever the chat is. */
  private el = h("div", { "data-chat-pointing": "" });

  constructor(private box: HTMLElement, private around: Around, css: string) {
    const root = this.el.attachShadow({ mode: "open" });
    dress(root, css);
    root.append(this.layer);
    this.words.addEventListener("input", () => this.fits());
    this.card.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.end(); }
      if (e.key === "Enter" && !e.shiftKey && e.target === this.words) { e.preventDefault(); this.send(); }
      // With nothing written the arrows go to other things, and afterwards they are for the text.
      if (e.target === this.words && !this.words.value) this.arrow(e);
    });
    this.hint.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.end(); } else this.arrow(e); });
    this.covering();
  }

  /** While the chat is in a page. */
  connect(): void {
    const on = (target: EventTarget, name: string, f: (e: any) => void, how: AddEventListenerOptions = {}) => { target.addEventListener(name, f, { passive: true, ...how }); this.ends.push(() => target.removeEventListener(name, f, how)); };
    document.body.append(this.el);
    on(window, "pointermove", (e: PointerEvent) => this.moved(e), { capture: true });
    on(document.documentElement, "pointerleave", () => this.leave());
    // Whoever writes in the page isn't looking for this.
    on(window, "keydown", (e: KeyboardEvent) => {
      if (e.composedPath().includes(this.el)) return;
      this.leave();
      if (this.on && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.end(); }
    }, { capture: true, passive: false });
  }
  disconnect(): void {
    for (const end of this.ends.splice(0)) end();
    for (const one of [...this.going]) this.drop(one);
    this.leave(); this.on = false; this.now = this.back = null; this.draw();
    cancelAnimationFrame(this.frame); this.frame = 0;
    this.el.remove();
  }

  get pointing(): boolean { return this.on; }
  /** Whether something in this chat is still to be seen at its place. */
  holds(chat: string): boolean { return this.going.some((g) => g.chat.id === chat); }

  /** Starts to point. With an id it's at that thing already. Without one it's at the thing that has the keyboard, if there is one. asks: if a question waits, the keyboard goes there first, and only the next time on. */
  async point(id?: string, asks = true): Promise<void> {
    const at = document.activeElement, question = at !== this.el && asks && this.going.map((g) => g.el.querySelector<HTMLElement>(".question.open :is(button, input)")).find((q) => q);
    if (question) { question.focus(); return; }
    if (!(await this.look(true))) return;
    const thing = id !== undefined ? this.things.find((t) => t.id === id) : this.things.findLast((t) => t.at instanceof Element && t.at.contains(at));
    await this.begin(thing ?? null);
  }
  /** Shows where a thing is, if it's there. */
  async find(id: string): Promise<void> {
    await this.look(true);
    const thing = this.things.find((t) => t.id === id);
    if (!thing) return;
    bring(thing);
    const ring = h("div", { class: "ring" });
    this.layer.append(ring);
    requestAnimationFrame(() => { put(ring, seen(thing)); ring.classList.add("changed"); });
    setTimeout(() => ring.remove(), 1800);
  }
  /** Asks the page for its things. Gives back whether it has any to offer. now: also if that is going on already, because something has just changed. */
  async look(now = false): Promise<boolean> {
    if (this.asking) { const there = await this.asking; if (!now) return there; }
    const from = this.asked = Date.now();
    this.asking = (async () => {
      let all: Thing[] | null = [];
      try { all = await this.around.things(); } catch (e) { console.error(e); }
      this.take((all ?? []).filter((t) => t && typeof t.id === "string" && t.at).map((t) => ({ ...t, label: String(t.label), text: String(t.text) })));
      return !!all;
    })();
    try { return await this.asking; } finally { this.asking = null; this.every = Math.max(AGAIN_MS, 10 * (Date.now() - from)); }
  }

  // ---- What the page has ----

  private take(all: Thing[]): void {
    this.things = all;
    if (this.frame) this.dressed(); // the page may have gone dark
    const same = (thing: Thing | null) => thing && (all.find((t) => t.id === thing.id) ?? null);
    for (const one of this.going) {
      const now = same(one.thing);
      if (!now) continue; // it's gone, and what came of it stays where it was
      if (now.text !== one.thing.text) { one.changed = true; one.ring.classList.remove("changed"); void one.ring.offsetWidth; one.ring.classList.add("changed"); one.key = ""; }
      one.thing = now;
      if (!one.key) this.drawGoing(one);
    }
    this.over = same(this.over);
    if (this.now) { const now = same(this.now); if (now) this.now = now; else if (!this.words.value) this.now = null; this.draw(); }
  }
  /** What is under this point: of several, the smallest. */
  private under(x: number, y: number): Thing | null {
    let best: Thing | null = null, size = Infinity;
    for (const thing of this.things) {
      const raw = where(thing);
      if (!raw || !holds(raw, x, y) || raw.width * raw.height >= size) continue;
      const place = seen(thing);
      if (place && holds(place, x, y)) { best = thing; size = raw.width * raw.height; }
    }
    return best;
  }
  /** The things that are parts of the same one, in the page's order. */
  private beside(of: string | undefined): Thing[] { return this.things.filter((t) => this.parent(t)?.id === of); }
  private parent(thing: Thing): Thing | undefined { return thing.of === undefined || thing.of === thing.id ? undefined : this.things.find((t) => t.id === thing.of); }

  // ---- The sign at what the mouse is over ----

  private moved(e: PointerEvent): void {
    if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
    const path = e.composedPath();
    if (path.includes(this.el)) return;
    if (this.on) return;
    if (e.buttons || path.includes(this.box)) { this.leave(); return; }
    this.mouse = { x: e.clientX, y: e.clientY };
    if (Date.now() - this.asked > this.every) void this.look();
    clearTimeout(this.resting);
    // On the way to the sign one may come over something else.
    if (!this.sign.hidden) { const { x, y, width, height } = this.sign.getBoundingClientRect(); if (holds({ x: x - 12, y: y - 12, width: width + 24, height: height + 24 }, e.clientX, e.clientY)) return; }
    this.resting = setTimeout(() => {
      if (!this.mouse || this.on) return;
      this.over = this.under(this.mouse.x, this.mouse.y);
      this.draw();
    }, REST_MS);
  }
  private leave(): void { clearTimeout(this.resting); this.mouse = null; if (this.over && !this.on) { this.over = null; this.draw(); } }

  // ---- Pointing ----

  private async begin(thing: Thing | null): Promise<void> {
    if (!this.on) { const { activeElement } = document; this.back = activeElement instanceof HTMLElement && activeElement !== document.body ? activeElement : null; }
    for (const one of [...this.going]) if (one.seen) this.drop(one);
    this.keep();
    this.on = true; this.over = null;
    clearTimeout(this.resting);
    this.aim(thing);
    await this.look();
  }
  /** Goes to a thing, or to none yet. */
  private aim(thing: Thing | null): void {
    this.keep();
    this.now = thing;
    this.words.value = (thing && this.drafts.get(thing.id)) ?? "";
    if (thing && !inView(thing)) bring(thing);
    this.draw(); this.fits();
    (thing ? this.words : this.hint).focus({ preventScroll: true });
  }
  private keep(): void { if (!this.now) return; if (this.words.value.trim()) this.drafts.set(this.now.id, this.words.value); else this.drafts.delete(this.now.id); }
  end(): void {
    if (!this.on) return;
    this.keep();
    const { back } = this, had = this.el.shadowRoot!.activeElement;
    this.on = false; this.now = this.over = this.back = null;
    this.draw();
    if (had || document.activeElement === document.body) back?.focus({ preventScroll: true });
  }
  private arrow(e: KeyboardEvent): void {
    const way = WAYS[e.key];
    if (!way || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); e.stopPropagation();
    this.go(way);
  }
  /** Up and down go along, right goes to the first part of it, and left to what it's a part of. */
  private go(way: 1 | -1 | "in" | "out"): void {
    const { now } = this;
    if (!now) { const first = this.things.find((t) => inView(t) && !this.beside(t.id).length) ?? this.things[0]; if (first) this.aim(first); return; }
    const all = this.beside(this.parent(now)?.id), to = way === "in" ? this.beside(now.id)[0] : way === "out" ? this.parent(now) : all[all.findIndex((t) => t.id === now.id) + way];
    if (to) this.aim(to);
  }
  private send(): void {
    const text = this.words.value.trim(), { now } = this;
    if (!text || !now) return;
    const chat = this.around.chat(), { id, label, text: says } = now;
    this.words.value = ""; this.drafts.delete(now.id);
    const el = h("div", { class: "going", role: "status" }), ring = h("div", { class: "ring going-on" });
    const one: Going = { id: this.around.say(text, { id, label, text: says }), chat, thing: now, changed: false, el, ring, key: "", known: false, seen: false, unwatch: () => {} };
    // What was said about the same thing before has been seen now.
    for (const other of [...this.going]) if (other.thing.id === id && other.seen) this.drop(other);
    this.going.push(one);
    this.layer.append(ring, el);
    one.unwatch = chat.watch(() => this.drawGoing(one));
    this.drawGoing(one);
    this.end();
  }

  /** All that one does with the mouse or a finger while pointing goes here, and not to the page. */
  private covering(): void {
    const { cover } = this;
    let from: { x: number; y: number; id: number } | null = null, moved = false;
    cover.addEventListener("pointerdown", (e) => { e.preventDefault(); from = { x: e.clientX, y: e.clientY, id: e.pointerId }; moved = false; try { cover.setPointerCapture(e.pointerId); } catch { /* it is up already */ } });
    cover.addEventListener("pointermove", (e) => {
      if (from && e.pointerType !== "mouse" && (moved || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8)) { moved = true; this.scroll(e.clientX, e.clientY, from.x - e.clientX, from.y - e.clientY); from = { ...from, x: e.clientX, y: e.clientY }; }
      if (e.pointerType === "mouse") { this.mouse = { x: e.clientX, y: e.clientY }; this.over = this.under(e.clientX, e.clientY); this.draw(); }
    });
    cover.addEventListener("pointercancel", () => { from = null; });
    cover.addEventListener("pointerup", (e) => {
      const press = from && !moved;
      from = null;
      if (!press || e.button) return;
      const thing = this.under(e.clientX, e.clientY);
      if (thing) { if (thing.id !== this.now?.id) this.aim(thing); else this.words.focus(); } else if (!this.words.value.trim()) this.end();
    });
    // The keyboard stays where one writes.
    cover.addEventListener("mousedown", (e) => e.preventDefault());
    cover.addEventListener("wheel", (e) => { if (e.ctrlKey) return; e.preventDefault(); const by = [1, 16, innerHeight][e.deltaMode] ?? 1; this.scroll(e.clientX, e.clientY, e.deltaX * by, e.deltaY * by); }, { passive: false });
  }
  /** Scrolls what is under the cover. A frame does that itself, so it gets the turn of the wheel as an event. */
  private scroll(x: number, y: number, dx: number, dy: number): void {
    this.cover.hidden = true;
    const el = document.elementFromPoint(x, y);
    this.cover.hidden = false;
    if (el instanceof HTMLIFrameElement) { el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaX: dx, deltaY: dy })); return; }
    for (let at: Element | null = el; at; at = at.parentElement ?? ((at.getRootNode() as ShadowRoot).host ?? null)) {
      const { scrollTop, scrollLeft } = at;
      if (at !== document.documentElement && at !== document.body && !/auto|scroll/.test(getComputedStyle(at).overflow)) continue;
      at.scrollBy(dx, dy);
      if (at.scrollTop !== scrollTop || at.scrollLeft !== scrollLeft) return;
    }
    document.scrollingElement?.scrollBy(dx, dy);
  }

  // ---- What comes of it ----

  private drop(one: Going): void {
    clearTimeout(one.timer); one.unwatch(); one.el.remove(); one.ring.remove();
    this.going = this.going.filter((g) => g !== one);
    if (!this.holds(one.chat.id)) this.around.done(one.chat);
  }
  /** Draws how it stands: at work, a question, or what came of it. */
  private drawGoing(one: Going): void {
    const { chat, id } = one, { messages } = chat;
    if (!this.going.includes(one)) return;
    const unsent = chat.unsent.some((u) => u.id === id), at = messages.findIndex((m) => m.id === id);
    if (at >= 0) one.known = true;
    // The chat was deleted, or another version of this is on show there.
    if (chat.gone || (at < 0 && !unsent && one.known && chat.ready)) return this.drop(one);
    const answer = at < 0 ? undefined : messages.slice(at + 1).find((m) => m.from.kind === "agent");
    const asks = answer?.state === "working" ? answer.parts.findLast((p): p is Extract<Part, { type: "question" }> => p.type === "question" && p.answer === undefined) : undefined;
    const over = !!answer && answer.state !== "working", bad = over && ["failed", "cut"].includes(answer.state);
    const said = answer ? unmarked(answer.parts.flatMap((p) => (p.type === "text" ? p.text : [])).join("\n\n")).trim() : "";
    const doing = unsent ? (chat.live ? "Sending" : "No connection. It's sent when it's back.") : !answer ? (chat.busy ? "Waits for the answer before it" : "Sending") : chat.activity ?? "Working";
    const text = !over ? doing : answer.state === "stopped" ? "Stopped" : answer.state === "cut" ? "The server went away in the middle of this." : answer.state === "failed" ? answer.error ?? "It didn't work." : said || "Done";
    const key = JSON.stringify([asks?.id, over, text, one.changed]);
    if (key === one.key) return;
    one.key = key;
    one.ring.classList.toggle("going-on", !over);
    one.el.className = `going${asks ? " asks" : over ? " over" : ""}${bad ? " bad" : ""}`;
    const open = answer && iconButton("chat", "Open the chat", () => { const now = chat.messages.find((m) => m.id === answer.id) ?? answer; this.drop(one); this.around.reveal(chat, now); });
    if (asks) fill(one.el, question(asks, true, (given) => chat.answer(asks.id, given)));
    else fill(one.el, mark(!over), h("span", { class: "says" }, text), open, over ? iconButton("close", "Close", () => this.drop(one)) : iconButton("stop", "Stop", () => chat.stop()));
    clearTimeout(one.timer);
    if (over) {
      one.seen = true;
      if (document.visibilityState === "visible") this.around.read(chat, answer);
      // One has seen it happen, so nothing has to be closed. An answer in words waits until somebody has read it.
      if (one.changed && answer.state === "done") { const go = () => { one.timer = setTimeout(() => { if (one.el.matches(":hover, :focus-within")) go(); else this.drop(one); }, STAYS_MS); }; go(); }
    }
    // What a tool has changed may not have been seen yet.
    void this.look();
    this.draw();
  }

  // ---- Drawing ----

  private fits(): void { this.words.style.height = "auto"; this.words.style.height = `${Math.min(this.words.scrollHeight, 160)}px`; this.sends.disabled = !this.words.value.trim(); }
  private draw(): void {
    const { on, now, over } = this;
    this.cover.hidden = !on;
    this.hint.hidden = !on || !!now;
    this.card.hidden = !on || !now;
    this.box.classList.toggle("pointing", on);
    if (on && now) {
      if (this.called.textContent !== now.label) this.called.textContent = now.label;
      this.words.setAttribute("aria-label", `What should change in ${now.label}`);
      const whole = this.parent(now);
      this.whole.hidden = !whole;
      this.whole.title = whole ? `Change ${whole.label} instead` : "";
      if (whole && this.whole.textContent !== whole.label) fill(this.whole, h("span", {}, whole.label));
    }
    if (!on && !over && !this.going.length) this.place();
    else if (!this.frame) { this.dressed(); this.frame = requestAnimationFrame(() => this.tick()); }
  }
  /** Things move for many reasons, so where they are is looked at again in each frame, as long as something is at one of them. */
  private tick(): void {
    this.frame = 0;
    if (!this.on && !this.over && !this.going.length) return;
    if (Date.now() - this.asked > this.every && !this.asking) void this.look();
    this.place();
    this.frame = requestAnimationFrame(() => this.tick());
  }
  private place(): void {
    const { on, now, over } = this, room = { width: document.documentElement.clientWidth, height: window.visualViewport?.height ?? innerHeight };
    const clamp = (v: number, least: number, most: number) => Math.max(least, Math.min(v, Math.max(least, most)));
    put(this.ring, on && now ? seen(now) : null);
    put(this.hoverRing, on && over && over.id !== now?.id ? seen(over) : null);
    const at = !on && over ? seen(over) : null;
    this.sign.hidden = !at;
    if (at) {
      // Where a line or a paragraph begins, and on the corner of what is small, where there is mostly something beside it.
      const wide = at.width >= WIDE, before = at.x - SIGN - 6, right = at.x + at.width;
      move(this.sign, clamp(!wide ? right - SIGN / 2 : before >= 2 ? before : right + 4, 2, room.width - SIGN - 4), clamp(wide ? at.y + Math.min(at.height, 30) / 2 - SIGN / 2 : at.y - SIGN / 2, 2, room.height - SIGN - 2));
    }
    /** Under it, or over it, or else in it. */
    const near = (el: HTMLElement, place: Place | null) => {
      if (!place) return;
      const { offsetWidth: w, offsetHeight: t } = el, below = place.y + place.height + GAP, above = place.y - t - GAP;
      move(el, clamp(place.x, 12, room.width - w - 12), below + t <= room.height - 8 ? below : above >= 8 ? above : clamp(room.height - t - 12, 8, room.height));
    };
    if (on && now) near(this.card, seen(now) ?? where(now));
    for (const one of this.going) {
      const place = this.things.some((t) => t.id === one.thing.id) ? seen(one.thing) : null;
      put(one.ring, place);
      // Scrolled away, so it isn't in the way of anything else.
      if (place) one.el.dataset.at = "1";
      one.el.classList.toggle("away", !place && this.things.some((t) => t.id === one.thing.id));
      if (!place) { if (!one.el.dataset.at) move(one.el, 12, 12); continue; }
      // Beside it if there is room. Otherwise it's only the sign until there is something to read.
      const beside = place.x + place.width + GAP, roomy = place.width >= WIDE && beside + 240 <= room.width, small = !roomy && !one.el.matches(".asks, .over");
      one.el.classList.toggle("small", small);
      one.el.style.maxWidth = roomy ? `${Math.min(340, room.width - beside - 8)}px` : "";
      if (roomy) move(one.el, beside, clamp(place.y, 8, room.height - one.el.offsetHeight - 8));
      else if (small) move(one.el, clamp(place.x + place.width - 14, 2, room.width - one.el.offsetWidth - 2), clamp(place.y - 14, 2, room.height - 30));
      else near(one.el, place);
    }
  }
  /** The chat's colors, which a page may have set on the chat alone. */
  private dressed(): void {
    const theme = this.box.getAttribute("theme");
    if (theme) this.el.setAttribute("theme", theme); else this.el.removeAttribute("theme");
    if (this.el.parentNode !== document.body && this.box.isConnected) document.body.append(this.el);
    const has = getComputedStyle(this.box), page = getComputedStyle(document.body);
    for (const name of tokenNames) { const own = has.getPropertyValue(name); if (own && own !== page.getPropertyValue(name)) this.el.style.setProperty(name, own); else this.el.style.removeProperty(name); }
  }
}

const holds = (p: Place, x: number, y: number) => x >= p.x && x <= p.x + p.width && y >= p.y && y <= p.y + p.height;
const meet = (a: Place, b: Place): Place | null => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), width = Math.min(a.x + a.width, b.x + b.width) - x, height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
};
/** Where all of it is in the window, seen or not. */
function where({ at, inside }: Thing): Place | null {
  if (at instanceof Element) return at.isConnected ? at.getBoundingClientRect() : null;
  if (!inside) return at;
  if (!inside.isConnected) return null;
  const { left, top } = inside.getBoundingClientRect();
  return { ...at, x: at.x + left + inside.clientLeft, y: at.y + top + inside.clientTop };
}
/** The part of it that can be seen. null: none. */
function seen(thing: Thing): Place | null {
  let place = where(thing);
  if (!place) return null;
  const { at, inside } = thing;
  if (inside) place = meet(place, inside.getBoundingClientRect());
  for (let el = at instanceof Element ? at.parentElement : inside?.parentElement ?? null; el && place; el = el.parentElement) if (el !== document.body && el !== document.documentElement && getComputedStyle(el).overflow !== "visible") place = meet(place, el.getBoundingClientRect());
  return place && meet(place, { x: 0, y: 0, width: innerWidth, height: innerHeight });
}
/** Enough of it to know what it is. */
const inView = (thing: Thing): boolean => { const all = where(thing), part = seen(thing); return !!all && !!part && part.height >= Math.min(all.height, 40); };
function bring({ show, at }: Thing): void { if (show) show(); else if (at instanceof Element) at.scrollIntoView({ block: "nearest", inline: "nearest" }); }
function put(el: HTMLElement, place: Place | null): void {
  el.hidden = !place;
  if (place) { move(el, place.x - 3, place.y - 3); el.style.width = `${place.width + 6}px`; el.style.height = `${place.height + 6}px`; }
}
function move(el: HTMLElement, x: number, y: number): void { el.style.left = `${Math.round(x)}px`; el.style.top = `${Math.round(y)}px`; }
