import { PHONE_APP_ICON } from "@agenteschat/client/lib/app-icons";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedList, GroupedRow } from "@/ui";
import { router } from "@/ui/navigation";
import { Gap } from "../settings/parts";
import { AppIconPicture, useAppIconName } from "./AppIconPage";
import { useAppIcon } from "./app-icon";
import { Page } from "./parts";

/**
 * Aparência, pushed from Você: the app's icon, how a conversation looks, how agents talk to you and what is shown of
 * their work, and what Conversas lists. The theme is picked by its picture on Você itself (`ThemeCards`).
 */
export function AppearancePage() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const appIcon = useAppIcon();
  const appIconName = useAppIconName(appIcon.icon ?? PHONE_APP_ICON);
  const push = (href: string) => () => router.push(href as never);
  return (
    <Page title={t("mobile.me.appearance")}>
      <Gap />
      <GroupedList>
        {/* The app icon (ADR 0179): only where this build carries the others. */}
        {appIcon.supported && appIcon.icon ? (
          <GroupedRow
            leading={<AppIconPicture icon={appIcon.icon} />}
            label={t("appIcon.title")}
            value={appIconName}
            chevron
            onPress={push("/me/app-icon")}
          />
        ) : null}
        {org ? (
          <GroupedRow icon="text" label={t("settings.account.chat.title")} chevron onPress={push("/me/chat-look")} />
        ) : null}
        {/* What Conversas shows and in what order, kept on this phone (`useHomeLayout`). */}
        <GroupedRow icon="filter" label={t("mobile.homeLayout.title")} chevron onPress={push("/me/home-layout")} />
      </GroupedList>
      {org ? (
        <>
          <Gap />
          <GroupedList>
            <GroupedRow
              icon="agent"
              label={t("mobile.me.agentStyle")}
              value={
                org.agentStyle === "technical"
                  ? t("settings.account.agentStyleTechnical")
                  : t("settings.account.agentStyleSimple")
              }
              chevron
              onPress={push("/me/agent-style")}
            />
            <GroupedRow
              icon="eye"
              label={t("mobile.me.activity")}
              value={org.showActivity ? t("mobile.me.on") : t("mobile.me.off")}
              chevron
              onPress={push("/me/activity")}
            />
          </GroupedList>
        </>
      ) : null}
    </Page>
  );
}
