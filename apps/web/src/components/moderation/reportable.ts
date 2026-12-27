import type { Message } from "@agenteschat/client";

/** What a report can be about (ADR 0347): somebody else's message, a person's or an agent's. */
export const reportable = ({ author }: Pick<Message, "author">, meId: string): boolean =>
  (author.type === "person" || author.type === "agent") && author.id !== null && author.id !== meId;
