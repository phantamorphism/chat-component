// The few general pieces that the chat needs to be drawn. They are here together and nowhere else, so that a library can
// take their place: what uses them knows only these functions.

type Props<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], "style">>;
type Child = Node | string | null | undefined | false;

/** An element with its properties and children. Text is only ever text. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...there(children));
  return el;
}
/** Puts these in the place of what is in an element. */
export function fill(el: Element, ...children: Child[]): void { el.replaceChildren(...there(children)); }
const there = (children: Child[]) => children.filter((c): c is Node | string => !!c || c === "");

const ICONS = {
  chat: "M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H11l-4.5 4v-4h-1A1.5 1.5 0 0 1 4 14.5z",
  close: "M6 6l12 12M18 6L6 18", list: "M4 7h16M4 12h16M4 17h10", plus: "M12 5v14M5 12h14", send: "M12 19V5M6 11l6-6 6 6", stop: "M7.5 7.5h9v9h-9z",
  side: "M4 5.5h16v13H4zM14.5 5.5v13", float: "M4 5.5h16v13H4zM12 12h5.5v4H12z", clip: "M18.5 11.5l-6.6 6.6a4 4 0 0 1-5.7-5.7l7-7a2.7 2.7 0 0 1 3.8 3.8l-6.9 6.9a1.3 1.3 0 0 1-1.9-1.9l6-6",
  more: "M6 12h.01M12 12h.01M18 12h.01", down: "M12 5v14M6 13l6 6 6-6", chevron: "M8 10l4 4 4-4", copy: "M9 9h10v10H9zM5 15V5h10", again: "M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4", check: "M5 12.5l4.5 4.5L19 7.5", file: "M7 4h7l4 4v12H7zM14 4v4h4", cross: "M7 7l10 10M17 7L7 17",
  search: "M10.5 5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11M14.8 14.8L19.5 19.5",
};
export type Icon = keyof typeof ICONS;
export function icon(name: Icon): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", "icon");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}
export function iconButton(name: Icon, label: string, onclick: (e: MouseEvent) => void, className = ""): HTMLButtonElement {
  return h("button", { type: "button", className: `icon-button ${className}`, title: label, ariaLabel: label, onclick }, icon(name));
}

export interface Item { label: string; about?: string; checked?: boolean; /** Something that can't be undone. */ bad?: boolean; run(): void }
/** A menu under a button. The browser closes it when somebody presses beside it or Escape. */
export function menu(button: HTMLElement, items: (Item | string)[], { filter = false, up = false } = {}): HTMLElement {
  const list = h("div", { className: "menu-items", role: "menu" });
  const pop = h("div", { className: "menu", popover: "auto" });
  const draw = (words = "") => list.replaceChildren(...items.filter((i) => typeof i === "string" ? !words : i.label.toLowerCase().includes(words.toLowerCase())).slice(0, 200).map((i) => (typeof i === "string" ? h("p", { textContent: i })
    : h("button", { type: "button", className: i.bad ? "danger" : "", role: i.checked === undefined ? "menuitem" : "menuitemradio", ariaChecked: i.checked === undefined ? null : String(i.checked), onclick: () => { pop.hidePopover(); i.run(); } }, h("span", {}, h("b", { textContent: i.label }), i.about && h("small", { textContent: i.about })), i.checked && icon("check")))));
  draw();
  if (filter) pop.append(h("input", { type: "search", placeholder: "Search", ariaLabel: "Search", oninput: (e) => draw((e.target as HTMLInputElement).value) }));
  pop.append(list);
  pop.addEventListener("toggle", (e) => { if ((e as ToggleEvent).newState === "closed") { pop.remove(); button.setAttribute("aria-expanded", "false"); } });
  pop.addEventListener("keydown", (e) => {
    const all = [...pop.querySelectorAll("button")], at = all.indexOf(pop.getRootNode() instanceof ShadowRoot ? (pop.getRootNode() as ShadowRoot).activeElement as HTMLButtonElement : document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") e.stopPropagation(); // it closes the menu, not the chat
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
  });
  button.after(pop);
  button.setAttribute("aria-expanded", "true");
  pop.showPopover();
  const at = button.getBoundingClientRect(), { offsetWidth: w, offsetHeight: tall } = pop;
  const over = up || at.bottom + tall + 8 > innerHeight;
  pop.style.left = `${Math.max(8, Math.min(at.left, innerWidth - w - 8))}px`;
  pop.style.top = `${Math.max(8, over ? at.top - tall - 6 : at.bottom + 6)}px`;
  (pop.querySelector("input") ?? pop.querySelector<HTMLElement>("[aria-checked=true]") ?? pop.querySelector("button"))?.focus();
  return pop;
}

/** Asks before something that can't be undone. Escape means no, and so does Enter, until somebody goes to the other button. */
export function confirm(root: ParentNode, { title, text, yes, no = "Cancel" }: { title: string; text: string; yes: string; no?: string }): Promise<boolean> {
  return new Promise((resolve) => {
    const cancel = h("button", { type: "button", textContent: no, autofocus: true, onclick: () => dialog.close() });
    const heading = h("h2", { textContent: title }), about = h("p", { textContent: text });
    const dialog: HTMLDialogElement = h("dialog", { className: "confirm", ariaLabel: title }, heading, about, h("div", {}, cancel, h("button", { type: "button", className: "danger", textContent: yes, onclick: () => dialog.close("yes") })));
    dialog.addEventListener("close", () => { dialog.remove(); resolve(dialog.returnValue === "yes"); });
    dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); }); // beside it
    root.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}
