// Shows Markdown while it is being written. What a model writes can come from anywhere, so nothing of it is ever parsed
// as HTML: this makes elements from the parts it knows, and everything else stays text. Pictures become links, because
// loading one tells its server that somebody is reading.
import { Lexer } from "marked";
import type { Token, Tokens } from "marked";
import { h, icon } from "./kit";

/** Draws the text into the element. What hasn't changed since the last time stays, with whatever is selected in it. */
export function show(element: HTMLElement & { drawn?: string[] }, text: string): void {
  const tokens = new Lexer({ gfm: true, breaks: true }).lex(text).filter((t) => t.type !== "space" && t.type !== "def"), drawn = element.drawn ?? [];
  let same = 0;
  while (same < tokens.length && same < drawn.length && drawn[same] === tokens[same]!.raw) same++;
  while (element.childNodes.length > same) element.lastChild!.remove();
  for (const token of tokens.slice(same)) element.append(block(token));
  element.drawn = tokens.map((t) => t.raw);
}

function block(token: Token): Node {
  switch (token.type) {
    case "paragraph": return h("p", {}, ...line(token.tokens));
    case "heading": return h((["h3", "h3", "h4", "h4"] as const)[Math.min((token as Tokens.Heading).depth, 4) - 1]!, {}, ...line(token.tokens));
    case "code": return code(token as Tokens.Code);
    case "blockquote": return h("blockquote", {}, ...(token.tokens ?? []).filter((t) => t.type !== "space").map(block));
    case "hr": return h("hr");
    case "list": {
      const { ordered, start, items } = token as Tokens.List;
      const list = ordered ? h("ol", { start: Number(start) || 1 }) : h("ul");
      list.append(...items.map((item) => h("li", { class: item.task ? "task" : null }, item.task && h("input", { type: "checkbox", checked: !!item.checked, disabled: true }),
        ...item.tokens.filter((t) => t.type !== "space" && t.type !== "checkbox").flatMap((t) => (t.type === "text" ? line((t as Tokens.Text).tokens ?? [t]) : [block(t)])))));
      return list;
    }
    case "table": {
      const { header, rows, align } = token as Tokens.Table;
      const cell = (tag: "th" | "td") => (c: Tokens.TableCell, i: number) => { const el = h(tag, {}, ...line(c.tokens)); if (align[i]) el.style.textAlign = align[i]!; return el; };
      return h("div", { class: "table", tabindex: 0 }, h("table", { class: "ui-table" }, h("thead", {}, h("tr", {}, ...header.map(cell("th")))), h("tbody", {}, ...rows.map((row) => h("tr", {}, ...row.map(cell("td")))))));
    }
    case "text": return h("p", {}, ...line((token as Tokens.Text).tokens ?? [token]));
    default: return h("p", { textContent: token.raw });
  }
}

function line(tokens: Token[] = []): (Node | string)[] {
  return tokens.map((token): Node | string => {
    switch (token.type) {
      case "strong": return h("strong", {}, ...line(token.tokens));
      case "em": return h("em", {}, ...line(token.tokens));
      case "del": return h("s", {}, ...line(token.tokens));
      case "codespan": return h("code", { textContent: (token as Tokens.Codespan).text });
      case "br": return h("br");
      case "link": return link((token as Tokens.Link).href, line(token.tokens));
      case "image": return link((token as Tokens.Image).href, [(token as Tokens.Image).text || "Picture"]);
      case "escape": return (token as Tokens.Escape).text;
      case "text": return token.tokens ? h("span", {}, ...line(token.tokens)) : entities((token as Tokens.Text).text);
      default: return token.raw;
    }
  });
}
function link(href: string, inside: (Node | string)[]): Node {
  let url: URL | null = null;
  try { url = new URL(href, location.href); } catch { /* not an address */ }
  if (!url || !["http:", "https:", "mailto:"].includes(url.protocol)) return h("span", {}, ...inside);
  return h("a", { href: url.href, target: "_blank", rel: "noopener noreferrer", title: url.href }, ...inside);
}
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", mdash: "\u2014", ndash: "\u2013", hellip: "\u2026" };
const entities = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, ten, hex, name) => { if (name) return NAMED[name] ?? all; try { return String.fromCodePoint(ten ? Number(ten) : parseInt(hex, 16)); } catch { return all; } });

function code({ text, lang }: Tokens.Code): Node {
  const button = h("button", { type: "button", class: "ui-button ui-plain", onclick: () => void copy(text, button) }, icon("copy"), "Copy");
  return h("div", { class: "code" }, h("header", {}, h("span", { textContent: lang?.split(/\s/)[0] ?? "" }), button), h("pre", { tabindex: 0 }, h("code", { textContent: text })));
}
export async function copy(text: string, button: HTMLElement): Promise<void> {
  const before = [...button.childNodes];
  try { await navigator.clipboard.writeText(text); button.replaceChildren(icon("check"), "Copied"); } catch { button.replaceChildren("Can't copy here"); }
  setTimeout(() => button.replaceChildren(...before), 1500);
}
