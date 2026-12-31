// What goes between the component in the page and its server. Types only, so both sides and a host can import them.

/** Who somebody is. The host says so, see `who` in serveChat. */
export interface Person {
  id: string;
  name: string;
  /** The set of chats they see. Their own if left out, so people who share one name the same. */
  desk?: string;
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
  /** The number of the last message, and of the last one somebody has seen. */
  seq: number;
  read: number;
  archived: boolean;
}

export type Part =
  | { type: "text"; text: string }
  | { type: "file"; id: string; name: string; mime: string; size: number }
  /** What the page around the chat sent along: what is open there, or selected. */
  | { type: "context"; label: string; text: string }
  /** Something the agent did. */
  | { type: "step"; id: string; title: string; state: "running" | "done" | "failed"; detail?: string }
  /** The agent waits for this answer. */
  | { type: "question"; id: string; text: string; options: string[]; /** Whether an answer in one's own words counts too. */ free: boolean; answer?: string }
  /** Another chat that was started or told something. */
  | { type: "chat"; chat: string; name: string };

export interface Message {
  id: string;
  seq: number;
  at: number;
  from: { kind: "person" | "agent" | "chat"; name: string; /** For a chat: which one. */ id?: string };
  parts: Part[];
  /** queued: it goes along with the next answer. cut: the server went away in the middle. */
  state: "queued" | "done" | "working" | "stopped" | "failed" | "cut";
  error?: string;
}

export interface Model { id: string; name: string; about?: string }
export interface AgentInfo { name: string; label: string }
export interface Pick { agent: string | null; model: string | null }
export interface FileInfo { id: string; name: string; mime: string; size: number }

/** To the page, about the list. */
export type DeskFrame =
  | { t: "desk"; me: { id: string; name: string }; chats: ChatInfo[] }
  | { t: "chat"; chat: ChatInfo };
/** From the page, about the list. */
export type DeskAsk =
  | { t: "new"; id: string; name: string }
  | { t: "rename"; id: string; name: string }
  | { t: "archive"; id: string; archived: boolean }
  | { t: "read"; id: string; seq: number };

/** To the page, about one chat. */
export type ChatFrame =
  | { t: "open"; messages: Message[]; more: boolean; activity: string | null; agents: AgentInfo[]; /** What would have to be there, when nobody can answer. */ needs: string[]; pick: Pick }
  | { t: "older"; messages: Message[]; more: boolean }
  /** A message that is new, or takes the place of the one with its id. */
  | { t: "message"; message: Message }
  /** The next piece of a text that is being written. */
  | { t: "add"; id: string; part: number; text: string }
  | { t: "activity"; text: string | null }
  | { t: "pick"; pick: Pick }
  | { t: "models"; agent: string; models: Model[]; problem?: string }
  /** For the page around the chat. The component passes it on as an event. */
  | { t: "host"; name: string; detail: unknown };
/** From the page, about one chat. */
export type ChatAsk =
  | { t: "send"; /** Made by the page, so that sending twice is sending once. */ id: string; text: string; files: FileInfo[]; context: { label: string; text: string } | null }
  | { t: "stop" }
  | { t: "retry" }
  | { t: "answer"; question: string; text: string }
  | { t: "pick"; pick: Pick }
  | { t: "models"; agent: string }
  | { t: "older"; before: number };

export const LIMITS = { text: 100_000, context: 20_000, file: 10 * 1024 * 1024, files: 10, name: 80 };
