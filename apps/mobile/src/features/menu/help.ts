import { useAuthConfig } from "@agenteschat/client";
import { changelogUrl, docsUrl } from "@agenteschat/i18n/docs";
import { appLocale } from "@agenteschat/i18n/locale";
import { useTranslation } from "react-i18next";
import type { IconName } from "@/ui";
import { router } from "@/ui/navigation";
import { openPage } from "../ai/parts";
import { type HelpRow, helpRows } from "../me/logic";
import { SUPPORT_CHAT_ROUTE } from "../me/support-chat";
import { chooseAction } from "../settings/parts";

/** What helps, picked at the finger: who answers, the help center, what one has to say and what is new. */
export function useHelp(): () => void {
  const { t, i18n } = useTranslation();
  const server = useAuthConfig().data;
  // The site's pages in the app's language; the support chat and the feedback form are sheets.
  const site = appLocale([i18n.language], true) ?? "en";
  const rows: Record<HelpRow, { label: string; icon: IconName; onPress: () => void }> = {
    contact: {
      label: t("supportChat.open"),
      icon: "comment",
      onPress: () => router.push(SUPPORT_CHAT_ROUTE as never),
    },
    docs: { label: t("mobile.me.helpCenter"), icon: "book", onPress: () => openPage(docsUrl(site)) },
    feedback: { label: t("feedback.open"), icon: "message", onPress: () => router.push("/feedback") },
    news: { label: t("mobile.me.whatsNew"), icon: "sparkle", onPress: () => openPage(changelogUrl(site)) },
  };
  return () =>
    chooseAction(
      t("mobile.me.help"),
      helpRows(server).map((row) => rows[row]),
      t("mobile.common.cancel"),
    );
}
