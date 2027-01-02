// The general pieces that the chat is drawn with. Nearly all of them are Palette's, and this file is the only one that
// knows Palette. The few at the end are here because Palette has no answer for them in a shadow root yet.
import { h, icon as drawing, useStyles } from "@phantamorphism/palette";
import type { Child, UiMenu } from "@phantamorphism/palette";
import tokens from "palette:tokens";

export { h };
/** Puts these in the place of what is in an element. */
export function fill(el: Element, ...children: Child[]): void { el.replaceChildren(...h("div", null, ...children).childNodes); }

const sheets = new Map<string, CSSStyleSheet>();
const sheet = (css: string) => { let is = sheets.get(css); if (!is) { is = new CSSStyleSheet(); is.replaceSync(css); sheets.set(css, is); } return is; };
/** The names of Palette's tokens. */
export const tokenNames = [...new Set([...tokens.matchAll(/--page(-ui-[\w-]+):var\(/g)].map((m) => `-${m[1]}`))];
/** Gives a shadow root Palette's tokens and looks, and then a stylesheet of its own. They count inside whatever has the class `ui`. */
export function dress(root: ShadowRoot, css: string): void {
  useStyles(root);
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet(tokens), sheet(css)];
}

/**
 * The face of whoever answers, and the only place that says what it looks like. Palette has no mark for an agent yet, so
 * this is its first letter. When there is one, it goes in here.
 */
export function face(name: string): HTMLElement { return h("ui-avatar", { name, kind: "agent", style: "--ui-avatar: 20px" }); }

/**
 * The sign that something can be changed here by saying so, and the only place that says what it looks like. It isn't
 * designed yet, so this is the plain shape that Palette gives an agent: round, with one sharp corner. working: it's being done.
 */
export function mark(working = false): Element { return drawn("M12 0a12 12 0 0 1 0 24H.6A.6.6 0 0 1 0 23.4V12A12 12 0 0 1 12 0z", `mark${working ? " working" : ""}`); }
function drawn(d: string, className: string): Element {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", className);
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

/** Drawings that Palette lacks. defineIcons() doesn't help: if the page has loaded Palette too, its copy does the drawing and wouldn't know them. */
const OWN = {
  beside: "M5.5 4.5h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2zM14.5 4.5v15",
  float: "M5.5 4.5h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2zM12.5 12h4.5v4h-4.5z",
  mic: "M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5",
  aloud: "M4 9.5v5h3.5l5 4v-13l-5 4zM16 9.2a4 4 0 0 1 0 5.6M18.6 6.6a7.6 7.6 0 0 1 0 10.8",
};
export type Icon = keyof typeof OWN | "attach" | "chat" | "check" | "close" | "copy" | "down" | "edit" | "end" | "left" | "page" | "plus" | "refresh" | "right" | "send" | "side" | "stop";
export function icon(name: Icon): Element {
  return name in OWN ? drawn(OWN[name as keyof typeof OWN], "own-icon") : drawing(name);
}
/** A button with only a drawing. Its name is a plain title: data-ui-tip shows it in the page, where Palette's styles may not be. */
export function iconButton(name: Icon, label: string, onclick: (e: MouseEvent) => void, className = ""): HTMLButtonElement {
  return h("button", { type: "button", class: `ui-button ui-plain ui-only ${className}`, title: label, "aria-label": label, onclick }, icon(name));
}

export interface Item { label: string; about?: string; checked?: boolean; /** Something that can't be undone. */ bad?: boolean; run(): void }
export type Items = (Item | string)[];
/** A string is a label over the items after it, or only says something when there are none. */
function rows(menu: UiMenu, items: Items, words = ""): Child[] {
  const all: HTMLElement[] = [];
  let into: HTMLElement | null = null;
  items.forEach((i, at) => {
    if (typeof i === "string") {
      if (words) return;
      if (typeof items[at + 1] === "object") all.push(into = h("div", { role: "group", "aria-label": i })); else all.push(h("p", { class: "ui-label" }, i));
    } else if (i.label.toLowerCase().includes(words.toLowerCase())) {
      const button = h("button", { type: "button", class: i.bad ? "ui-danger" : null, "aria-checked": i.checked, onclick: () => { menu.close(); i.run(); } }, i.about ? h("span", { class: "both" }, i.label, h("small", {}, i.about)) : i.label);
      if (into && !words) into.append(button); else all.push(button);
    }
  });
  return all.slice(0, 200);
}
let buttons = 0;
/** A menu on a button. What is in it is asked for each time it opens, and again with the function this gives back. `long`: it gets a field to search in. */
export function menuOn(button: HTMLButtonElement, items: () => Items, { long = () => false, opened }: { long?: () => boolean; opened?: () => void } = {}): { menu: UiMenu; again(): void } {
  const menu = h("ui-menu");
  const again = () => {
    const now = items(), list = h("div", {}, ...rows(menu, now));
    const field = long() && h("input", { type: "search", class: "ui-input", placeholder: "Search", "aria-label": "Search", oninput: () => fill(list, ...rows(menu, now, field ? field.value : "")) });
    // The menu goes to a row by its first letters, and here they are meant for the field.
    if (field) field.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); menu.close(); } // some browsers only empty the field
      if (!["ArrowDown", "ArrowUp", "Tab"].includes(e.key)) e.stopPropagation();
    });
    fill(menu, field, list);
    if (menu.open) (field || (menu.querySelector<HTMLElement>("[aria-checked=true]") ?? menu.querySelector("button")))?.focus();
  };
  inside(menu);
  menu.addEventListener("ui-open", () => { again(); opened?.(); });
  // Palette puts the keyboard on a row when it opens, so this comes after that.
  menu.addEventListener("toggle", () => setTimeout(() => { if (menu.open) menu.querySelector("input")?.focus(); }));
  menu.for = button.id ||= `button-${++buttons}`; // and not menu.button, which is lost when the chat moves to another place in the page
  return { menu, again };
}
/** A menu for a row, when somebody presses it with the other button. It is gone when it closes, and a plain press on the row still opens the row. */
export function menuAt(row: HTMLButtonElement, items: Items): void {
  const menu = h("ui-menu");
  fill(menu, ...rows(menu, items));
  inside(menu);
  menu.button = row;
  row.popoverTargetElement = null;
  menu.addEventListener("ui-close", () => { menu.remove(); row.removeAttribute("aria-haspopup"); row.removeAttribute("aria-expanded"); });
  row.after(menu);
  menu.show();
}
/** Escape closes the menu and not what is around it. */
const inside = (menu: UiMenu) => menu.addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopPropagation(); });

/** Asks before something that can't be undone, or with `mild` before something else that somebody should know first. This is Palette's ask(), which puts its dialog in the page, where its styles may not be. Escape means no, and so does Enter, until somebody goes to the other button. */
export function confirm(root: ParentNode, { title, text, yes, no = "Cancel", mild }: { title: string; text: string; yes: string; no?: string; mild?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    const cancel = h("button", { type: "button", class: "ui-button", onclick: () => dialog.close() }, no);
    const dialog: HTMLDialogElement = h("dialog", { class: "ui-dialog", "aria-label": title }, h("form", { method: "dialog" }, h("h2", { class: "ui-title" }, title), h("p", {}, text),
      h("footer", {}, cancel, h("button", { class: `ui-button ui-main${mild ? "" : " ui-danger"}`, value: "yes" }, yes))));
    dialog.addEventListener("close", () => { dialog.remove(); resolve(dialog.returnValue === "yes"); });
    dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); }); // beside it
    root.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}
