import type { Agent } from "../agent";
import { claudeCode, codex } from "./acp";
import { anthropic } from "./anthropic";
import { openai } from "./openai";
import { workersAI } from "./workers-ai";

export type * from "../agent";
export { acp, claudeCode, codex } from "./acp";
export type { AcpOptions } from "./acp";
export { anthropic, openai, workersAI };
/** Keys first, then what is signed in on this machine, and Workers AI last, because it needs nothing but a binding. */
export const builtInAgents: Agent[] = [anthropic, openai, claudeCode, codex, workersAI];
