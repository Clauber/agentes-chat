import type { FileConversationRef } from "@agenteschat/client";
import { draftKeyOf } from "@agenteschat/client/lib/composer-drafts";
import { askText, lastWords } from "./logic";

/**
 * The glass at a file's foot (ADR 0339) as the way to its conversation (ADR 0199), the pure part: what it says at rest,
 * what the words written in it become, and where the ones not sent wait. `FileDock` draws it; the tests read it.
 */

/** What the glass says at rest. A press writes, but for something new to read: that opens the conversation. */
export type DockLine =
  /** My own words, not sent yet. */
  | { kind: "draft"; text: string }
  /** An agent at work in the conversation now: its sentence, in its color. */
  | { kind: "working"; agentId: string; text: string }
  /** Said by someone else and not read yet: "Flor: Done, the Sunday dish changed." */
  | { kind: "unread"; text: string }
  /** What may be done here: "Ask Flor for a change", or with nobody to ask "Talk about this document". */
  | { kind: "hint" };

export interface DockLineInput {
  /** The words left in the glass, or in the conversation's own field. */
  draft: string;
  /** The working sentence and its agent, while one works there. */
  working: { agentId: string; text: string } | null;
  /** The last thing said by someone else, only while the conversation has something unread. */
  unread: { name: string; text: string } | null;
}

export function dockLine({ draft, working, unread }: DockLineInput): DockLine {
  const mine = draft.replace(/\s+/g, " ").trim();
  if (mine) return { kind: "draft", text: mine };
  if (working?.text) return { kind: "working", ...working };
  const news = unread ? lastWords(unread.name, unread.text) : "";
  if (news) return { kind: "unread", text: news };
  return { kind: "hint" };
}

/** Someone named in the words, as the server reads a mention: an address ("me@example.com") names nobody. */
const NAMES_SOMEONE = /(^|[^\p{L}\p{N}_@.])@[\p{L}\p{N}]/u;

/**
 * What the words are sent as: an agent answers only who calls it, so they call the one the glass says it asks, unless
 * they name someone themselves. `called`: that agent is.
 */
export function dockSend(text: string, agent: { handle: string } | null): { body: string; called: boolean } {
  const words = text.trim();
  if (!agent) return { body: words, called: false };
  if (!NAMES_SOMEONE.test(words)) return { body: askText(agent.handle, words), called: true };
  const names: string[] = words.toLowerCase().match(/@[\p{L}\p{N}_-]+/gu) ?? [];
  return { body: words, called: names.includes(`@${agent.handle.toLowerCase()}`) };
}

/** Where a file's unsent words wait until it has a conversation, which its first message makes. */
export const unmadeKey = (fileId: string) => `file:${fileId}`;

/** And once it has one: with that conversation's own, so its field, the lists and the glass show the same words. */
export const fileDraftKey = (fileId: string, talk: FileConversationRef | null | undefined) =>
  talk ? draftKeyOf(talk.channelId, talk.rootId) : unmadeKey(fileId);
