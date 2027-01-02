// What the main chat can do with the others. It gets these tools and no other chat does, so chats can't start each other in circles.
import type { Tool } from "../agent";
import type { Person } from "../protocol";
import type { DeskObject } from "./desk";

const object = (properties: Record<string, unknown>, ...required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
const string = (description: string) => ({ type: "string", description });
const text = (value: unknown, name: string): string => { if (typeof value !== "string" || !value.trim()) throw new Error(`${name}: this has to be a text`); return value.trim(); };

/** `spend` is called before a chat gets something to do, and fails when that would be too much. */
export function control(desk: DurableObjectStub<DeskObject>, person: Person, spend: () => Promise<void>): Tool[] {
  const id = string("The chat's id, from chat_list");
  const named = async (chat: unknown) => (await desk.list()).find((c) => c.id === chat);
  return [
    { name: "chat_list", description: "The person's other chats, with how each one stands: idle, working, waiting for the person, or failed.", input: object({}), title: "Looking at the chats", reads: true,
      run: async () => JSON.stringify((await desk.list()).filter((c) => !c.main).map(({ id, name, state, last, archived }) => ({ id, name, state, last, ...(archived && { archived }) }))) },
    { name: "chat_start", description: "Starts a chat with an agent of its own and gives it something to do. It knows nothing but what you tell it. Returns at once. What comes of it arrives here as a message.",
      input: object({ name: string("A short name for the list"), text: string("What to do, with everything it needs to know") }, "name", "text"), title: ({ name }) => `Starting ${name}`,
      run: async (input) => {
        const name = text(input.name, "name"), what = text(input.text, "text");
        await spend();
        const chat = await desk.make(crypto.randomUUID(), name);
        await desk.tellChat(chat.id, what, person);
        return { text: `Started. Its id is ${chat.id}.`, chat: { id: chat.id, name: chat.name } };
      } },
    { name: "chat_tell", description: "Says something in one of the chats. If it's busy, it takes that up when it's done. The answer arrives here as a message.", input: object({ chat: id, text: string("What to say") }, "chat", "text"), title: "Telling a chat",
      run: async (input) => { const to = text(input.chat, "chat"), what = text(input.text, "text"); if (!(await named(to))) throw new Error("There is no such chat."); await spend(); const chat = await desk.tellChat(to, what, person); return { text: `Told ${chat.name}.`, chat: { id: chat.id, name: chat.name } }; } },
    { name: "chat_read", description: "The last messages of one of the chats.", input: object({ chat: id, last: { type: "integer", minimum: 1, maximum: 50, description: "How many. 10 if left out" } }, "chat"), title: "Reading a chat", reads: true,
      run: async (input) => JSON.stringify(await desk.readChat(text(input.chat, "chat"), input.last ?? 10)) },
    { name: "chat_stop", description: "Stops what one of the chats is doing.", input: object({ chat: id }, "chat"), title: "Stopping a chat",
      run: async (input) => (await desk.stopChat(text(input.chat, "chat")) ? "Stopped." : "It wasn't doing anything.") },
    { name: "chat_rename", description: "Gives one of the chats another name.", input: object({ chat: id, name: string("The new name") }, "chat", "name"), title: "Renaming a chat",
      run: async (input) => { if (!(await named(input.chat))) throw new Error("There is no such chat."); await desk.rename(input.chat, text(input.name, "name")); return "Renamed."; } },
    { name: "chat_archive", description: "Puts a chat away. It stays under Archived, and nothing in it is lost.", input: object({ chat: id }, "chat"), title: "Putting a chat away",
      run: async (input) => { if (!(await named(input.chat))) throw new Error("There is no such chat."); await desk.archive(input.chat, true); return "Archived."; } },
  ];
}
