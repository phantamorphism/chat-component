// What goes between the component in the page and its server. Types only, so both sides and a host can import them.

/** Who somebody is. The host says so, see `who` in serveChat. */
export interface Person {
  id: string;
  name: string;
  /** The set of chats they see. Their own if left out, so people who share one name the same. */
  desk?: string;
  /** Whose use this counts as, for `limits` in serveChat. Their own if left out, so people who share one name the same. */
  account?: string;
  /** When who they are has to be shown again, in milliseconds, such as when their pass runs out. The page then connects anew, and nothing that is being written is lost. */
  until?: number;
  /** Whatever the host needs to know again in `tools`, such as what this person's pass is limited to. It is kept with the chat and never sent to a page. Put no secrets in it. */
  with?: unknown;
}

export type ChatState = "idle" | "working" | "waiting" | "failed";
/** A chat as the list shows it. */
export interface ChatInfo {
  id: string;
  name: string;
  /** The one that can start, tell, read and stop the others. There is one, and it can't be put away. */
  main: boolean;
  state: ChatState;
  /** When something last happened in it. */
  at: number;
  /** The first words of the last message. */
  last: string;
  /** The number of the last message. */
  seq: number;
  /** The number of the last one that whoever gets this list has seen. What others have seen isn't in it. */
  read: number;
  archived: boolean;
}

export type Part =
  | { type: "text"; text: string }
  | { type: "file"; id: string; name: string; mime: string; size: number }
  /** What the page around the chat sent along: what is open there, or selected. */
  | { type: "context"; label: string; text: string; /** The person has pointed at this in the page, and it is what their words are about. Its id, as the page knows it. */ thing?: string }
  /** Something the agent did. */
  | { type: "step"; id: string; title: string; state: "running" | "done" | "failed"; detail?: string; /** It only looked at something, so nothing is different after it. */ reads?: boolean; /** The answer ended in the middle of it, so it may be done or not. */ cut?: boolean }
  /** The agent waits for this answer. */
  | { type: "question"; id: string; text: string; options: string[]; /** Whether an answer in one's own words counts too. */ free: boolean; answer?: string }
  /** Another chat that was started or told something. */
  | { type: "chat"; chat: string; name: string }
  /** What was done in versions that are no longer on show, when this was written. It wasn't undone. */
  | { type: "stands"; done: string[]; chats: { id: string; name: string }[] };

export interface Message {
  id: string;
  seq: number;
  at: number;
  from: { kind: "person" | "agent" | "chat"; name: string; /** For a chat: which one. */ id?: string };
  parts: Part[];
  /** queued: it goes along with the next answer. cut: the server went away in the middle. */
  state: "queued" | "done" | "working" | "stopped" | "failed" | "cut";
  error?: string;
  /** Nobody had written: the main chat went on by itself, because of what came from another chat. */
  alone?: boolean;
  /** It was edited: the ids of all its versions, the oldest first, with its own among them. Only one is on show, with what was said after it. */
  versions?: string[];
  /** A result from another chat, which no longer says this, because something was edited there. */
  gone?: boolean;
}

/** A message that was found, with the words around what was looked for. */
export interface Hit {
  chat: string;
  message: string;
  seq: number;
  at: number;
  from: Message["from"];
  /** Every second piece is one of the words. */
  text: string[];
  /** It's in a version that isn't on show. `turn` puts it there. */
  aside?: boolean;
}

export interface Model { id: string; name: string; about?: string }
export interface AgentInfo { name: string; label: string }
export interface Pick { agent: string | null; model: string | null }
/** Whether the main chat goes on by itself when another chat is done. */
export interface Acts { /** null: this chat can't, or the host doesn't want it. */ on: boolean | null; /** Something came in, and it waits until somebody writes, because it has gone far enough by itself or was stopped. */ rests: boolean }
export interface FileInfo { id: string; name: string; mime: string; size: number }

/** What is counted. */
export interface Amounts {
  /** Every one that was begun, also by the main chat on its own, and also if it was stopped. */
  answers: number;
  /** What models have read and written. What they read from their cache isn't in it. */
  tokens: number;
  /** In dollars, as far as it's known: an agent says it, or the host has given prices. */
  cost: number;
}
export type Per = "hour" | "day" | "month";
/** How much may be used at most in each hour, day or month. */
export interface Limit extends Partial<Amounts> { per: Per }
/** How much somebody has used. */
export interface Use {
  /** Goes up with each change, so that an older one that comes later doesn't count. */
  turn: number;
  /** The day and the month that go on now, and the hour if that has a limit. `most`: what is limited. */
  spans: (Amounts & { per: Per; starts: number; ends: number; most?: Partial<Amounts> })[];
  /** Others have a part in it. */
  shared?: boolean;
}

/** To the page, about the list. */
export type DeskFrame =
  | { t: "desk"; me: { id: string; name: string }; chats: ChatInfo[]; /** Left out if it can't be told at the moment. */ use?: Use }
  | { t: "use"; use: Use }
  | { t: "chat"; chat: ChatInfo }
  /** Somebody has deleted it. */
  | { t: "gone"; id: string }
  /** What was found, newest first. `id` is the one that was asked with. */
  | { t: "found"; id: string; hits: Hit[]; more: boolean };
/** From the page, about the list. */
export type DeskAsk =
  | { t: "new"; id: string; name: string }
  | { t: "rename"; id: string; name: string }
  | { t: "archive"; id: string; archived: boolean }
  /** For good, with everything in it. The page asks first. */
  | { t: "delete"; id: string }
  /** Looks through all the chats. The next one takes the place of one that is still going on. */
  | { t: "find"; id: string; text: string }
  | { t: "read"; id: string; seq: number };

/** To the page, about one chat. */
export type ChatFrame =
  | { t: "open"; messages: Message[]; more: boolean; activity: string | null; agents: AgentInfo[]; /** What would have to be there, when nobody can answer. */ needs: string[]; pick: Pick; acts: Acts }
  | { t: "older"; messages: Message[]; more: boolean }
  /** Another version is on show, or a new one was made. These take the place of all messages. */
  | { t: "turned"; messages: Message[]; more: boolean }
  /** What the page has sent was there already, in a version that isn't on show. */
  | { t: "taken"; id: string }
  /** A message that is new, or takes the place of the one with its id. */
  | { t: "message"; message: Message }
  /** The next piece of a text that is being written. */
  | { t: "add"; id: string; part: number; text: string }
  | { t: "activity"; text: string | null }
  | { t: "pick"; pick: Pick }
  | { t: "acts"; acts: Acts }
  | { t: "models"; agent: string; models: Model[]; problem?: string }
  /** For the page around the chat. The component passes it on as an event. */
  | { t: "host"; name: string; detail: unknown };
/** From the page, about one chat. */
export type ChatAsk =
  | { t: "send"; /** Made by the page, so that sending twice is sending once. */ id: string; text: string; files: FileInfo[]; context: { label: string; text: string } | null; /** What the person has pointed at in the page. */ thing?: { id: string; label: string; text: string }; /** The message that this is a new version of. What came after that one is no longer on show, and this one is answered. */ edits?: string }
  /** Shows the version with this message in it. Not while somebody answers. */
  | { t: "turn"; id: string }
  | { t: "stop" }
  | { t: "retry" }
  | { t: "answer"; question: string; text: string }
  | { t: "pick"; pick: Pick }
  /** Whether the main chat goes on by itself. */
  | { t: "acts"; on: boolean }
  | { t: "models"; agent: string }
  | { t: "older"; before: number };

export const LIMITS = { text: 100_000, context: 20_000, file: 10 * 1024 * 1024, files: 10, name: 80, find: 200, /** Seconds somebody can speak for in one go to a service, and the bytes that this makes. */ speech: 300, sound: 10 * 1024 * 1024 };
