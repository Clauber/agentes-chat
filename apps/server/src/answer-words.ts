import { runFailureParts } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { serverBody } from "@agenteschat/client/lib/message-body";
import { noAiReceiptLine } from "@agenteschat/client/lib/no-ai";
import type { MessageView, Unanswered } from "@agenteschat/engine";
import { serverTranslator } from "@agenteschat/i18n";
import type { AppLocale } from "@agenteschat/i18n/locale";

/**
 * What the apps say by themselves in a conversation, for a surface that draws only the words it is given (the browser
 * extension's panel): by the same code, in the reader's language.
 */
const words = (locale: AppLocale) => serverTranslator(locale) as unknown as Parameters<typeof runFailureParts>[0];

/**
 * A message's text. A note the server wrote in the agent's name is stored in English. One that names an hour stays as
 * it is stored: only the reader's own device knows their time zone.
 */
export const bodyWords = (locale: AppLocale, { body, meta }: Pick<MessageView, "body" | "meta">): string =>
  meta?.usageWait || meta?.bodyCode === "routine_declined"
    ? body
    : serverBody(words(locale), body, meta ?? undefined, locale);

/** Why an agent leaves a message with no answer: the line the apps draw under that message. */
export function unansweredWords(locale: AppLocale, { agent, receipt }: Unanswered): { words: string; failed: boolean } {
  const t = words(locale);
  const { errorCode, errorParams: params } = receipt;
  if (receipt.status !== "failed") {
    const wait = receipt.outage ? "outage" : (receipt.computer ?? receipt.usage ?? "queued");
    return { words: t(`receipts.${wait}`, { count: 1, names: agent }), failed: false };
  }
  if (!receipt.reason) {
    const { lead, why } = runFailureParts(t, agent, errorCode ? { code: errorCode, params } : undefined, locale);
    return { words: why ? `${lead} ${why}` : lead, failed: true };
  }
  // Kept until the workspace has its plan: nothing went wrong.
  if (errorCode === "plan_hold") return { words: t("noAi.kept.channel"), failed: false };
  const line = noAiReceiptLine(errorCode ? { code: errorCode, params } : undefined);
  const why = line ? t(line.key, { ...agentGrammar(agent), model: line.model }) : t("noAi.receipt");
  return { words: why, failed: true };
}
