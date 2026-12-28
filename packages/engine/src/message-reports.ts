import { type Database, eq, schema } from "@agenteschat/db";
import { requireAccessTo } from "./channels";
import { isConfidential } from "./confidential";
import { inertText } from "./email/inert";
import { NotFoundError } from "./errors";
import { FEEDBACK_ABOUT_MAX, queueFeedback } from "./feedback";
import { forwardedOf } from "./forwarded";
import { mediaOf } from "./media";
import { readableBody, voiceOf } from "./message-preview";
import { fileIdsOf, getMessage } from "./messages";

/**
 * A person's report of a message someone else, or an agent, wrote (ADR 0347): one email to whoever runs the server, or
 * the agentes.chat team, as a feedback goes (`feedbackDestination`). The author isn't told, nor anyone in the workspace.
 */

const { agents, users } = schema;

/** What a report says is wrong, as the email writes it. */
export const MESSAGE_REPORT_REASONS = {
  harassment: "Harassment or threats",
  hate: "Hate or discrimination",
  sexual: "Sexual content",
  scam: "A scam or a lie",
  illegal: "Something illegal",
  other: "Something else",
} as const;
export type MessageReportReason = keyof typeof MESSAGE_REPORT_REASONS;

/**
 * The words are the ones stored here, read as the reporter reads them (a sealed message's are its notice), never what the
 * app sent. In the email they are inert: no address or number in them opens anything. The job is no workspace's
 * (`orgId` null), so nothing done to the workspace holds it back.
 */
export async function reportMessage(
  db: Database,
  input: {
    to: string;
    version: string;
    orgId: string;
    messageId: string;
    reason: MessageReportReason;
    reporter: { id: string; name: string; email: string };
  },
) {
  const gone = () => new NotFoundError("Message not found");
  const message = await getMessage(db, input.orgId, input.messageId);
  if (!message || message.deletedAt) throw gone();
  // One answer whether it doesn't exist or isn't theirs to read.
  const { membership } = await requireAccessTo(db, input.reporter.id, input.orgId, message.channelId, gone);
  const { authorUserId, authorAgentId } = message;
  if (authorUserId === input.reporter.id || (!authorUserId && !authorAgentId)) throw gone();
  const [author] = authorUserId
    ? await db.select({ name: users.name }).from(users).where(eq(users.id, authorUserId))
    : await db
        .select({ name: agents.name })
        .from(agents)
        .where(eq(agents.id, authorAgentId as string));
  // A sealed message's body is its notice (ADR 0190), and nothing else of it is read: what it forwards is sealed too.
  // A recording's are all its words, typed and spoken: `readableBody` keeps only the typed ones.
  const sealed = isConfidential(message.meta);
  const own = sealed || voiceOf(message.meta) ? message.body : readableBody(message.body, message.meta);
  // What it forwards, a recording's words included, unless it has none of its own and already reads as them.
  const passed = sealed ? "" : (forwardedOf(message.meta)?.body ?? "");
  const media = mediaOf(message.meta);
  const said = [own, passed === own ? "" : passed, media ? `(${media.kind})` : ""];
  const files = fileIdsOf(message.meta);
  await queueFeedback(db, {
    orgId: null,
    // The same report pressed twice is one email.
    key: `message-report:${message.id}:${input.reporter.id}:${input.reason}`,
    feedback: {
      to: input.to,
      subject: "Report of a message",
      name: input.reporter.name,
      email: input.reporter.email,
      orgName: membership.orgName,
      text: MESSAGE_REPORT_REASONS[input.reason],
      about: {
        kind: authorAgentId ? "agent message" : "message",
        label: inertText(author?.name ?? ""),
        text: said
          .flatMap((words) => words.split("\n"))
          .map((line) => inertText(line, FEEDBACK_ABOUT_MAX))
          .filter(Boolean)
          .join("\n"),
      },
      facts: [
        ["Workspace id", input.orgId],
        ["Channel id", message.channelId],
        ["Message id", message.id],
        [authorAgentId ? "Agent id" : "Author id", authorAgentId ?? authorUserId ?? ""],
        ["Sent", message.createdAt.toISOString()],
        ...(files.length > 0 ? ([["Files", files.join(" ")]] as [string, string][]) : []),
      ],
      version: input.version,
    },
  });
}
