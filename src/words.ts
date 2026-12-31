// Looking for words in a text, the same way on both sides: capitals and accents don't count, and every word has to be there.

/** A text as it is compared. */
export const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The words of a query. The same one twice is once, and there are never many. */
export const wordsOf = (query: string): string[] => [...new Set(fold(query).split(/\s+/).filter(Boolean))].slice(0, 10);
export const has = (text: string, words: string[]): boolean => { const all = fold(text); return words.length > 0 && words.every((w) => all.includes(w)); };

/** Markdown as one reads it, for a line where nothing is drawn. Only the marks go, so an asterisk between numbers stays, and so does what is no Markdown. */
export const unmarked = (text: string): string => text
  .replace(/^[ \t]*(?:```.*|\|?[ \t]*:?-{3,}:?[ \t]*(?:\|.*)?)$/gm, "").replace(/^[ \t]*(?:#{1,6}|>+|[-*+]|\d+\.)[ \t]+/gm, "").replace(/`/g, "")
  .replace(/!?\[([^\][\n]*)\]\([^()\s]*\)/g, "$1").replace(/(^|[\s([{"'“‘|])[*~]{1,3}(?=\S)/gm, "$1").replace(/(?<=\S)[*~]{1,3}(?=$|[\s.,;:!?)\]}"'”’|])/gm, "")
  .replace(/^[ \t]*\||\|[ \t]*$/gm, "").replace(/[ \t]+\|[ \t]+/g, " · ");

/** The piece of a text around the first word that was found, cut up so that every second piece is one of the words. */
export function around(text: string, words: string[], before = 40, length = 160): string[] {
  const flat = text.replace(/\s+/g, " ").trim();
  // Where each character of the folded text comes from: folding can make a text longer or shorter.
  let all = "";
  const from: number[] = [];
  let at = 0;
  for (const char of flat) { const f = fold(char); for (let i = 0; i < f.length; i++) from.push(at); all += f; at += char.length; }
  from.push(at);
  const found: [number, number][] = [];
  for (const word of words) for (let i = all.indexOf(word); i >= 0; i = all.indexOf(word, i + word.length)) {
    // The last character with its accents, which can be characters of their own.
    const last = from[i + word.length - 1]!;
    found.push([from[i]!, last + /^.\p{M}*/su.exec(flat.slice(last, last + 20))![0].length]);
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  // It starts at a word, and never in the middle of a character.
  let start = Math.max(0, (found[0]?.[0] ?? 0) - before);
  if (start > 0) { const space = flat.indexOf(" ", start); start = space >= 0 && space < (found[0]?.[0] ?? 0) ? space + 1 : found[0]?.[0] ?? 0; }
  let end = Math.min(flat.length, start + length);
  if (/[\uD800-\uDBFF]/.test(flat[end - 1] ?? "") && end < flat.length) end--;
  const pieces: string[] = [];
  let done = start;
  for (const [a, b] of found) {
    if (a < done || b > end) continue;
    pieces.push(flat.slice(done, a), flat.slice(a, b));
    done = b;
  }
  pieces.push(flat.slice(done, end));
  if (start > 0) pieces[0] = `…${pieces[0]}`;
  if (end < flat.length) pieces[pieces.length - 1] += "…";
  return pieces;
}
