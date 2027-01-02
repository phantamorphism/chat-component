// Counts what somebody uses. It's kept in a desk object of its own for each account, which has no chats in it, so that
// all their chats count in one place, whoever started them, and two that begin at the same moment count one after the other.
import { mostOf, reached, spanOf } from "../limits";
import type { Limit, Per, Use } from "../protocol";

/** What one answer has used so far. */
export interface Taken { tokens: number; cost: number }
/** An answer that is older than this isn't corrected any more. */
const KEEP_MS = 40 * 24 * 3600 * 1000;
/** Money is counted in whole billionths of a dollar, because small fractions don't add up to what they should. */
const NANO = 1e9;
type Sums = { answers: number; tokens: number; cost: number };

export class Counter {
  constructor(private storage: DurableObjectStorage) {
    storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS counted (id TEXT PRIMARY KEY, at INTEGER NOT NULL, tokens INTEGER NOT NULL DEFAULT 0, cost INTEGER NOT NULL DEFAULT 0, told INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS spans (per TEXT NOT NULL, start INTEGER NOT NULL, answers INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0, cost INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (per, start));`);
  }

  use(limits: Limit[]): Use {
    const now = Date.now();
    return { turn: this.storage.kv.get<number>("turn") ?? 0, spans: (["hour", "day", "month"] as Per[]).flatMap((per) => {
      const { start, ends } = spanOf(per, now), most = mostOf(limits, per);
      if (per === "hour" && !most) return [];
      const { answers, tokens, cost } = this.storage.sql.exec<Sums>("SELECT answers, tokens, cost FROM spans WHERE per = ? AND start = ?", per, start).toArray()[0] ?? { answers: 0, tokens: 0, cost: 0 };
      return [{ per, starts: start, ends, answers, tokens, cost: cost / NANO, ...(most && { most }) }];
    }) };
  }
  /** An answer wants to begin. It counts from now on, or a limit is reached and it may not. */
  begin(id: string, limits: Limit[]): { may: boolean; use: Use } {
    return this.storage.transactionSync(() => {
      const now = Date.now(), use = this.use(limits);
      if (reached(use, undefined, now)) return { may: false, use };
      for (const [table, time] of [["counted", "at"], ["spans", "start"]]) this.storage.sql.exec(`DELETE FROM ${table} WHERE ${time} < ?`, now - KEEP_MS);
      this.storage.sql.exec("INSERT INTO counted (id, at) VALUES (?, ?)", id, now);
      this.add(now, { answers: 1, tokens: 0, cost: 0 });
      return { may: true, use: this.use(limits) };
    });
  }
  /** All that an answer has used until now. Saying it twice is saying it once. It belongs to the day on which the answer began. `guess`: only counts if nobody has said anything of this one. */
  took(id: string, { tokens, cost }: Taken, guess = false): void {
    this.storage.transactionSync(() => {
      const [was] = this.storage.sql.exec<{ at: number; tokens: number; cost: number; told: number }>("SELECT at, tokens, cost, told FROM counted WHERE id = ?", id).toArray();
      if (!was || (guess && was.told)) return;
      const now = { tokens: Math.max(was.tokens, Math.round(tokens)), cost: Math.max(was.cost, Math.round(cost * NANO)) };
      this.storage.sql.exec("UPDATE counted SET tokens = ?, cost = ?, told = 1 WHERE id = ?", now.tokens, now.cost, id);
      this.add(was.at, { answers: 0, tokens: now.tokens - was.tokens, cost: now.cost - was.cost });
    });
  }
  /** Nothing came of this one and it has used nothing, so it doesn't count. */
  drop(id: string): void {
    this.storage.transactionSync(() => {
      const [was] = this.storage.sql.exec<{ at: number }>("DELETE FROM counted WHERE id = ? AND tokens = 0 AND cost = 0 RETURNING at", id).toArray();
      if (was) this.add(was.at, { answers: -1, tokens: 0, cost: 0 });
    });
  }
  private add(at: number, { answers, tokens, cost }: Sums): void {
    for (const per of ["hour", "day", "month"] as Per[]) this.storage.sql.exec(`INSERT INTO spans (per, start, answers, tokens, cost) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (per, start) DO UPDATE SET answers = answers + excluded.answers, tokens = tokens + excluded.tokens, cost = cost + excluded.cost`, per, spanOf(per, at).start, answers, tokens, cost);
    this.storage.kv.put("turn", (this.storage.kv.get<number>("turn") ?? 0) + 1);
  }
}
