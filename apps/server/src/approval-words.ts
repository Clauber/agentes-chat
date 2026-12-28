import { approvalCommand, approvalDetail, approvalSaidKeys } from "@agenteschat/client/lib/approval-review";
import { approvalTitle, approvalValues, ownRequestWords } from "@agenteschat/client/lib/approval-words";
import { sentText } from "@agenteschat/client/lib/text";
import type { ApprovalView, ApprovalWording } from "@agenteschat/engine";
import { serverTranslator } from "@agenteschat/i18n";
import type { AppLocale } from "@agenteschat/i18n/locale";

const words = (locale: AppLocale) => serverTranslator(locale) as unknown as Parameters<typeof approvalTitle>[0];

/**
 * An approval's title where the server says it to a person (a push, a line on an outside chat surface): the title
 * the apps' cards show, by the same code, in that person's language.
 */
export const approvalWording: ApprovalWording = (locale, approval) => approvalTitle(words(locale), approval);

/** Asked for the access itself, and not a call's values: the apps say what it gives in a sentence. */
const GIVES = new Set(["request_permission", "request_public_link"]);

/**
 * All a waiting request would run with, whole, for a card that has no "See details" to open (the browser extension's
 * panel): a command as it is, and the rest with the labels of the app's own review. Nothing for what a card draws as
 * itself: an email, and what the person's browser stopped at.
 */
export function approvalShown(
  locale: AppLocale,
  approval: ApprovalView,
): { code: string | null; rows: { label: string; value: string }[] } {
  // An agent that always asks has a yes to its whole script, before any of it: that is shown as any other request.
  const isStopped = approval.tool === "personal_browser" && "snapshot" in approval.params;
  if (approval.status !== "pending" || approval.email || isStopped) return { code: null, rows: [] };
  const t = words(locale);
  const said = GIVES.has(approval.tool) ? approvalDetail(approval, { t }) : ownRequestWords(approval);
  if (said) return { code: null, rows: [{ label: t("common.details"), value: said }] };
  const command = approvalCommand(approval);
  const skip = new Set([...(command?.keys ?? []), ...approvalSaidKeys(approval)]);
  const params = Object.fromEntries(Object.entries(approval.params).filter(([key]) => !skip.has(key)));
  const values = approvalValues({ ...approval, params }, { long: true, files: t("issues.files.title"), locale });
  return { code: command && sentText(command.code), rows: values.map(([label, value]) => ({ label, value })) };
}
