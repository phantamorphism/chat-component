// A question that an agent has asked, with the answers to press. It is drawn in the chat, and at the thing it is about.
import type { Part } from "../protocol";
import { h, icon } from "./kit";
import { show } from "./markdown";

/** open: it can still be answered. */
export function question(part: Extract<Part, { type: "question" }>, open: boolean, answer: (text: string) => void): HTMLElement {
  const text = h("div", { class: "ui-prose" }), el = h("div", { class: `question ui-card${open ? " open" : ""}` }, text);
  show(text, part.text);
  if (part.answer !== undefined) el.append(h("p", { class: "answer" }, icon("check"), h("span", {}, part.answer)));
  else if (!open) el.append(h("p", { class: "answer" }, "Not answered"));
  else {
    if (part.options.length) el.append(h("div", { class: "ui-row" }, ...part.options.map((o) => h("button", { type: "button", class: "ui-button", onclick: () => answer(o) }, o))));
    if (part.free) { const own = h("input", { class: "ui-input", placeholder: "Your answer", "aria-label": "Your answer" }); el.append(h("form", { onsubmit: (e: Event) => { e.preventDefault(); if (own.value.trim()) answer(own.value); } }, own, h("button", { class: "ui-button" }, "Answer"))); }
  }
  return el;
}
