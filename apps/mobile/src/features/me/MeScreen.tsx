import { useApi, useAuthConfig, useLinksShown } from "@agenteschat/client";
import { CLOUD_AFFILIATES_URL, showsAbout } from "@agenteschat/client/lib/about";
import { isAppLocale, localeInfo } from "@agenteschat/i18n/locale";
import { useMutation } from "@tanstack/react-query";
import Constants from "expo-constants";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";
import { signOut } from "@/features/account";
import { useSiriSwitch } from "@/features/calls/siri";
import { useSoundChoice } from "@/lib/sounds";
import { useOrg } from "@/providers/org";
import {
  confirmAction,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  type IconName,
  SCREEN_X,
  useToast,
} from "@/ui";
import { useWide } from "@/ui/TwoPane";
import { openPage } from "../ai/parts";
import { useHelp } from "../menu/help";
import { Gap } from "../settings/parts";
import { FocusLive, goBack } from "../shared/parts";
import { SkyPage } from "../shared/SkyPage";
import { PageSplitScreen, type SplitPages, useLitPage, useOpenPage } from "../shared/SplitPanes";
import { StatusScreen } from "../status/StatusScreen";
import { AboutPage } from "./AboutPage";
import { AccountPage } from "./AccountPage";
import { AppearancePage } from "./AppearanceScreen";
import { SKY, TAKES } from "./head";
import { offersCloudAffiliates, offersReferrals } from "./logic";
import { MeHead, MeHeadSmall, useMySky } from "./MeHead";
import {
  LanguagePage,
  NotificationsPage,
  StartPage,
  usePushSwitch,
  useSoundLabel,
  useStartLabel,
} from "./PreferencePages";
import { SoundsPage } from "./SoundsPage";
import { LinkedAccountsPage } from "./SurfaceLink";
import { ME_FALLBACK, type MePageHref, meSplit } from "./split";
import { ThemeCards } from "./ThemeCards";
import { WideRows } from "./WideRows";

/**
 * Your own pages as their routes draw them (`app/(app)/(main)/me/*`), so each can stand beside this one on a large
 * screen (ADR 0212; `ME_PAGES` names them).
 */
const ME_PAGE_VIEWS = {
  "/me/status": () => <StatusScreen />,
  "/me/notifications": () => <NotificationsPage />,
  "/me/linked-accounts": () => <LinkedAccountsPage />,
  "/me/start": () => <StartPage />,
  "/me/appearance": () => <AppearancePage />,
  "/me/sounds": () => <SoundsPage />,
  "/me/language": () => <LanguagePage />,
  "/me/about": () => <AboutPage />,
  "/me/account": () => <AccountPage />,
} satisfies SplitPages & Record<MePageHref, () => ReactNode>;

/**
 * Você, pushed from your photo: you, large in your own sky with your status beside you (`MeHead`), then what is yours:
 * the app's look, picked by its picture, what you like of it, your account and who helps. What is the workspace's, and
 * the places, are in the menu under the tabs; a large screen (ADR 0212), which has none, lists them here (`WideRows`) and
 * keeps this page on the left with the page a row opens on the right, its row lit (`PageSplitScreen`).
 */
export function MeScreen() {
  return (
    <FocusLive>
      <PageSplitScreen
        store={meSplit}
        pages={ME_PAGE_VIEWS}
        fallback={ME_FALLBACK}
        list={<MePage />}
        testID="me-split"
      />
    </FocusLive>
  );
}

function MePage() {
  const { t } = useTranslation();
  const open = useOpenPage();
  const look = useMySky();
  const wide = useWide();
  return (
    <SkyPage
      look={look}
      tall={SKY.tall}
      melt={SKY.melt}
      head={(at) => <MeHead at={at} />}
      small={<MeHeadSmall />}
      takes={TAKES}
      actions={[{ icon: "pen", sf: "pencil", label: t("mobile.me.edit"), onPress: () => open("/me/account") }]}
    >
      <View style={styles.groups}>
        {wide ? <WideRows /> : null}
        <GroupedHeader>{t("shell.theme")}</GroupedHeader>
        <ThemeCards />
        <Gap />
        <Preferences />
        <Gap />
        <Yours />
        <Gap />
        <Rest />
      </View>
    </SkyPage>
  );
}

/** A row that opens one of your pages, lit while that page stands beside this one. */
function usePageRow() {
  const open = useOpenPage();
  const lit = useLitPage();
  return (href: string, icon: IconName, label: string, value?: string | undefined) => (
    <GroupedRow
      key={href}
      icon={icon}
      label={label}
      {...(value ? { value } : {})}
      {...lit(href)}
      chevron
      onPress={() => open(href)}
    />
  );
}

/** How the app looks, tells you things and opens, each with what it is now. */
function Preferences() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const row = usePageRow();
  const push = usePushSwitch().on;
  const sounds = useSoundChoice();
  const soundLabel = useSoundLabel();
  const startLabel = useStartLabel();
  return (
    <GroupedList>
      {row("/me/appearance", "palette", t("mobile.me.appearance"))}
      {row(
        "/me/notifications",
        "bell",
        t("mobile.me.notifications"),
        push === null ? undefined : push ? t("mobile.me.on") : t("mobile.me.off"),
      )}
      {row(
        "/me/sounds",
        "sound",
        t("mobile.me.sounds"),
        sounds === "off" ? t("mobile.me.soundsOff") : soundLabel(sounds),
      )}
      {org ? row("/me/start", "home", t("mobile.me.start"), startLabel) : null}
      {row(
        "/me/language",
        "globe",
        t("mobile.me.language"),
        isAppLocale(i18n.language) ? localeInfo(i18n.language).native : i18n.language,
      )}
      <SiriRow />
    </GroupedList>
  );
}

/** Siri calls whom they name (ADR 0356), on an iPhone whose calls the app's are. */
function SiriRow() {
  const { t } = useTranslation();
  const { on, turn } = useSiriSwitch();
  if (on === undefined) return null;
  const label = t("mobile.me.siri");
  return (
    <GroupedRow
      icon="call"
      label={label}
      hint={{ name: t("common.about", { label }), text: t("mobile.me.siriHint") }}
      toggle={on === true}
      onPress={turn}
    />
  );
}

/** What is yours: the account, what is linked to it and your AIs. */
function Yours() {
  const { t } = useTranslation();
  const row = usePageRow();
  return (
    <GroupedList>
      {row("/me/account", "person", t("mobile.me.account.title"))}
      {/* The outside apps linked to the account and the Google account of their meetings, for who has either. */}
      {useLinksShown() ? row("/me/linked-accounts", "link", t("settings.section.links")) : null}
      {row("/ai-accounts", "chart", t("settings.section.usage"))}
    </GroupedList>
  );
}

/** Who helps, what else there is to know, the way out and which version this is. */
function Rest() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const row = usePageRow();
  const help = useHelp();
  const server = useAuthConfig().data;
  const api = useApi();
  const toast = useToast();
  // Minted on the tap and opened at once: the link lasts minutes and opens once (ADR 0192).
  const referrals = useMutation({
    mutationFn: () => api.account.referralsLink(),
    onSuccess: ({ url }) => openPage(url),
    onError: () => toast({ title: t("referrals.failed"), tone: "danger" }),
    meta: { silent: true },
  });
  const leave = () =>
    confirmAction({
      title: t("mobile.me.signOutConfirm"),
      text: t("mobile.me.signOutConfirmText"),
      action: t("mobile.me.signOut"),
      onConfirm: () => {
        goBack();
        void signOut();
      },
    });
  return (
    <>
      <GroupedList>
        <GroupedRow icon="help" label={t("mobile.me.help")} menu onPress={help} />
        {offersReferrals(server) ? (
          <GroupedRow
            icon="wallet"
            label={t("referrals.open")}
            chevron
            disabled={referrals.isPending}
            onPress={() => referrals.mutate()}
          />
        ) : null}
        {offersCloudAffiliates(server, org, Platform.OS) ? (
          <GroupedRow icon="out" label={t("referrals.open")} onPress={() => openPage(CLOUD_AFFILIATES_URL)} />
        ) : null}
        {showsAbout(server) ? row("/me/about", "info", t("settings.section.about")) : null}
      </GroupedList>
      <Gap />
      <GroupedList>
        <GroupedRow label={t("mobile.me.signOut")} danger onPress={leave} />
      </GroupedList>
      {VERSION ? <GroupedFooter>{t("mobile.me.version", { version: VERSION })}</GroupedFooter> : null}
    </>
  );
}

/** The app's version and its build ("0.1.0 (104)"): what someone reporting a problem reads out. */
const VERSION = (() => {
  const { expoConfig } = Constants;
  const build = Platform.OS === "ios" ? expoConfig?.ios?.buildNumber : expoConfig?.android?.versionCode;
  return [expoConfig?.version, build ? `(${build})` : null].filter(Boolean).join(" ");
})();

const styles = StyleSheet.create({ groups: { paddingHorizontal: SCREEN_X } });
