// How much somebody has used, and how much they may: the same words and the same sums on both sides.
import type { Amounts, Limit, Per, Use } from "./protocol";

type Span = Use["spans"][number];
const KINDS = ["answers", "tokens", "cost"] as const;
const PERS: Per[] = ["hour", "day", "month"];
/** From this part of a limit on, people see how much is left. */
const NEAR = 0.8;

/** An hour, a day and a month begin and end for everybody at the same moment, by UTC. */
export function spanOf(per: Per, at: number): { start: number; ends: number } {
  const d = new Date(at), [y, m, day, h] = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours()];
  if (per === "month") return { start: Date.UTC(y, m), ends: Date.UTC(y, m + 1) };
  return per === "day" ? { start: Date.UTC(y, m, day), ends: Date.UTC(y, m, day + 1) } : { start: Date.UTC(y, m, day, h), ends: Date.UTC(y, m, day, h + 1) };
}

/** What a host has set, checked. Something that isn't a number would never be reached, so it's an error and not a limit that nobody notices is missing. */
export function checked(limits: Limit | Limit[] | null | undefined): Limit[] {
  return [limits ?? []].flat().map((limit) => {
    if (!PERS.includes(limit?.per)) throw new Error(`limits: per has to be one of ${PERS.join(", ")}`);
    const set = KINDS.filter((kind) => limit[kind] !== undefined);
    if (!set.length) throw new Error(`limits: nothing is limited per ${limit.per}`);
    for (const kind of set) if (typeof limit[kind] !== "number" || !(limit[kind]! >= 0)) throw new Error(`limits: ${kind} per ${limit.per} has to be a number`);
    return limit;
  });
}
/** What may be used at most in each, the least of it if there are several limits. */
export function mostOf(limits: Limit[], per: Per): Partial<Amounts> | undefined {
  const most: Partial<Amounts> = {};
  for (const limit of limits) if (limit.per === per) for (const kind of KINDS) if (limit[kind] !== undefined) most[kind] = Math.min(limit[kind]!, most[kind] ?? Infinity);
  return Object.keys(most).length ? most : undefined;
}

/** An amount in words. Large numbers of tokens are rounded, since nobody counts them one by one. */
export function amount(kind: keyof Amounts, n: number): string {
  if (kind === "cost") return `$${n > 0 && n < 0.01 ? "0.01" : n.toFixed(2)}`;
  const short = kind === "answers" || n < 1000 ? String(n) : n < 999_500 ? `${n < 9950 ? Number((n / 1000).toFixed(1)) : Math.round(n / 1000)}K` : `${(n / 1e6).toFixed(n < 9.95e6 ? 1 : 0)}M`;
  return `${short} ${n === 1 ? kind.slice(0, -1) : kind}`;
}
/** The limit that is reached, the one that lasts longest if there are several. `only`: looks at these. */
export function reached(use: Use, only: readonly (keyof Amounts)[] = KINDS, now = Date.now()): { span: Span; kind: keyof Amounts } | null { return at(use, 1, only, now); }
/** One that is nearly reached. */
export const near = (use: Use, now = Date.now()) => at(use, NEAR, KINDS, now);
function at(use: Use, part: number, only: readonly (keyof Amounts)[], now: number): { span: Span; kind: keyof Amounts } | null {
  const all = use.spans.filter((s) => s.most && s.ends > now).flatMap((span) => only.filter((kind) => span.most![kind] !== undefined && span[kind] >= span.most![kind]! * part).map((kind) => ({ span, kind })));
  return all.reduce<(typeof all)[number] | null>((a, b) => (a && a.span.ends >= b.span.ends ? a : b), null);
}
export const limitOf = ({ span, kind }: { span: Span; kind: keyof Amounts }): string => `The limit of ${amount(kind, span.most![kind]!)} ${span.per === "hour" ? "an" : "a"} ${span.per}`;
/** An amount beside what it may be at most, if that is limited. */
export function share(span: Span, kind: keyof Amounts): string {
  const most = span.most?.[kind], now = amount(kind, span[kind]);
  return most === undefined ? now : `${kind === "cost" ? now : now.split(" ")[0]} of ${amount(kind, most)}`;
}
/** The amount to show when there is room for one: the one that is nearest to its limit, or how many answers there were today. */
export function first(use: Use): { span: Span; kind: keyof Amounts } {
  const part = ({ span, kind }: { span: Span; kind: keyof Amounts }) => (span.most![kind] ? span[kind] / span.most![kind]! : 1);
  const all = use.spans.flatMap((span) => KINDS.filter((kind) => span.most?.[kind] !== undefined).map((kind) => ({ span, kind })));
  return all.length ? all.reduce((a, b) => (part(b) > part(a) ? b : a)) : { span: use.spans.find((s) => s.per === "day")!, kind: "answers" };
}
/** As it is now. When a day is over, the next one begins with nothing, also before the server has said so. */
export const current = (use: Use, now = Date.now()): Use => ({ ...use, spans: use.spans.map((s) => { if (s.ends > now) return s; const { start, ends } = spanOf(s.per, now); return { ...s, starts: start, ends, answers: 0, tokens: 0, cost: 0 }; }) });
/** How many tokens a text has, where nobody has counted them: about one for four letters. */
export const guessed = (letters: number): number => Math.ceil(letters / 4);
