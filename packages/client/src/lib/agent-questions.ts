import type { AgentQuestion } from "../api/types";

/** Whether an agent's question waits on this person: it is for them, or for anyone in the conversation. */
export const questionWaitsOn = (q: Pick<AgentQuestion, "requestedForUserId">, meId: string | null | undefined) =>
  !q.requestedForUserId || q.requestedForUserId === meId;

/** `meta.question` of a message: an agent's question to a person. */
export function isQuestion(v: unknown): v is AgentQuestion {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === "string" && typeof o.text === "string" && typeof o.agentId === "string";
}

/** The email an agent's question is asked for, as its card says it. */
export interface QuestionEmail {
  /** Who wrote it, the server's words: their name and address. A card from before the parts: its whole line. */
  from: string;
  /** "" when it has none, or `from` already says it. */
  subject: string;
  /** Why the agent asks, "" when it doesn't say. */
  why: string;
}

/**
 * The email a question is asked for (ADR 0333), from its card's meta or its notification's `latest.email`. Null for any
 * other question: its reason may be all that says what it asks about, so it stays whole and in sight.
 */
export function questionEmailOf(meta: object | null | undefined): QuestionEmail | null {
  const { emailLine, emailFrom, emailSubject, why } = (meta ?? {}) as Record<string, unknown>;
  const line = typeof emailLine === "string" ? emailLine : "";
  const parted = typeof emailFrom === "string" && emailFrom !== "";
  if (!line && !parted) return null;
  const said = typeof why === "string" ? why : "";
  return {
    from: parted ? emailFrom : line,
    subject: parted && typeof emailSubject === "string" ? emailSubject : "",
    // A card's reason opens with that same line, for the apps that show it whole.
    why: (said.startsWith(line) ? said.slice(line.length) : said).trim(),
  };
}
