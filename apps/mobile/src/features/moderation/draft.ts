import type { Message } from "@agenteschat/client";

/** The message on its way to the report's sheet: a route carries text, not a message. */
let reporting: Message | null = null;

export const setReporting = (message: Message) => {
  reporting = message;
};
export const reportingNow = (): Message | null => reporting;

/** Somebody else's, a person's or an agent's: what a report can be about (ADR 0347). */
export const reportable = (m: Pick<Message, "author">, meId: string | null): boolean =>
  (m.author.type === "person" || m.author.type === "agent") && m.author.id !== null && m.author.id !== meId;
