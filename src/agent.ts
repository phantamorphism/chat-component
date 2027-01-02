// The contract for what answers. A plugin is made with this and nothing else, the ones in agents/ too.
import type { FileInfo, Message, Model } from "./protocol";

/** A Worker's bindings, with settings and secrets among them. */
export type Env = Record<string, unknown>;

export interface Agent {
  /** What CHAT_AGENT says to pick this one first. */
  name: string;
  /** What has to be there, in a sentence. People see it when nobody can answer. */
  needs: string;
  /** Whether it can answer here. null: it can't. Asked often, so it has to be quick. */
  find(env: Env): Promise<Found | null> | Found | null;
}
export interface Found {
  /** Shown to people. */
  label: string;
  /** What there is to pick from. Asked when somebody opens the picker. Leave it out, and there is no picker. */
  models?(): Promise<Model[]>;
  /** What an answer has cost comes along with `used`. Where money is limited, one that doesn't say so needs a price from the host. */
  costs?: boolean;
  /** Answers once. Returning means finished, throwing means failed, and people see the error's message. When the signal aborts, somebody pressed Stop. A string is short for a text event. */
  respond(turn: Turn): AsyncIterable<AgentEvent | string>;
  /** A chat was deleted. `memory` is what this agent kept with it. If something of the chat is kept elsewhere, such as a session on somebody's machine, delete it. Throwing means: ask again later. */
  forget?(memory: unknown): Promise<void>;
}

export type AgentEvent =
  /** The next piece of what it says, in Markdown. */
  | { type: "text"; text: string }
  /** What it is doing at the moment, in a few words. The next one takes its place. */
  | { type: "activity"; text: string }
  /** Something it does with a tool of its own. The same id again changes it. Calls through turn.call show up by themselves. */
  | { type: "step"; id: string; title: string; state: "running" | "done" | "failed"; detail?: string; /** It changes nothing. */ reads?: boolean }
  /** What it has used since the last time it said so, such as after each request to a model. It also counts when it comes right after Stop. */
  | { type: "used" } & Used;

/** Tokens, and what they cost. Each token is in one of these only. */
export interface Used {
  input: number;
  output: number;
  /** Read from the model's cache, and written to it. */
  cached?: number;
  stored?: number;
  /** In dollars. */
  cost?: number;
  /** Which model it was, for the host's prices. */
  model?: string;
}

export interface Turn {
  /** The id that this answer has in `messages` from the next turn on. */
  id: string;
  chat: { id: string; name: string; main: boolean };
  /** What the model is told about where it is, from the host and from here. */
  instructions: string;
  /**
   * Everything said so far, oldest first. The last ones are what to answer. People can edit a message, and go back to an
   * earlier version: then what came after it isn't here. An agent that remembers a conversation by itself has to compare.
   */
  messages: Message[];
  /** The host's tools, and in the main chat those for the other chats. */
  tools: ToolSpec[];
  call(tool: string, input: unknown): Promise<{ text: string; failed: boolean }>;
  /** Asks the person, and waits. With `free`, they can also answer in their own words. */
  ask(text: string, options?: string[], free?: boolean): Promise<string>;
  file(id: string): Promise<{ info: FileInfo; bytes: Uint8Array } | null>;
  /** null: whatever the agent uses by itself. */
  model: string | null;
  /** Kept with the chat for this agent, such as the id of a session. */
  memory: { get<T>(): T | undefined; set(value: unknown): void };
  signal: AbortSignal;
}

export interface ToolSpec { name: string; description: string; /** JSON Schema. */ input: Record<string, unknown> }
/** A tool that the host gives to whoever answers. */
export interface Tool extends ToolSpec {
  /** What people see while it runs, such as "Changing the note". */
  title?: string | ((input: any) => string);
  /** It only looks, and changes nothing. When a message is edited, people and agents are told what was done and stays, and this isn't worth a word then. */
  reads?: boolean;
  run(input: any, about: { chat: string; signal: AbortSignal }): Promise<string | ToolResult> | string | ToolResult;
}
export interface ToolResult {
  text: string;
  failed?: boolean;
  /** For the page around the chat, which gets it as an event. Such as: show this document. */
  event?: { name: string; detail?: unknown };
  /** A chat to link to. */
  chat?: { id: string; name: string };
}
