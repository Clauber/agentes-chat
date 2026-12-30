import type { AgentQuestion, AppNotification, Message } from "@agenteschat/client";

/**
 * A question an agent asks to answer an outsider's email (ADR 0333), as the server writes it: the card's message
 * (`postPauseCards`) and its notification's `latest` (`notifyQuestion`). `parted: false`: a card from before the line
 * about the email came in its parts too.
 */
export function emailQuestion({
  agentId,
  channelId,
  createdAt,
  from = "Rui Prado <rui.prado@example.net>",
  subject = "Shipping to Portugal",
  text = "Do we ship to Portugal, and how long does it take?",
  why = "The wiki has the prices, but not where we deliver.",
  choices = null,
  parted = true,
}: {
  agentId: string;
  channelId: string;
  createdAt: string;
  from?: string;
  subject?: string;
  text?: string;
  why?: string;
  choices?: string[] | null;
  parted?: boolean;
}): { message: Message; latest: AppNotification["latest"] } {
  const emailLine = [from, subject].flatMap((part) => (part ? [JSON.stringify(part)] : [])).join(": ");
  const email = {
    emailLine,
    ...(parted ? { emailFrom: from, emailSubject: subject } : {}),
    why: [emailLine, why].filter(Boolean).join("\n\n"),
  };
  const id = "m-mail-ask";
  const question: AgentQuestion = {
    id: "q-mail",
    agentId,
    channelId,
    threadId: null,
    messageId: id,
    runId: "r-mail",
    text,
    choices,
    status: "open",
    answer: null,
    answeredByUserId: null,
  };
  return {
    message: {
      id,
      channelId,
      threadId: null,
      author: { type: "agent", id: agentId },
      body: text,
      mentionedAgentIds: [],
      agentRunId: "r-mail",
      meta: { questionId: question.id, question, readOutside: true, ...email },
      createdAt,
    },
    latest: {
      text: `${emailLine} ${text}`,
      ...(choices ? { suggestions: choices } : {}),
      ...(parted ? { email: { question: text, emailFrom: from, emailSubject: subject, ...(why ? { why } : {}) } } : {}),
    },
  };
}
