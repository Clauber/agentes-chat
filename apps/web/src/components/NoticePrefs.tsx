import {
  type NoticeCategory,
  type NoticeLevel,
  type NoticePrefs,
  useNoticePrefs,
  useSetNoticeLevel,
  useSetNoticePref,
} from "@agenteschat/client";
import { inNoticeFrom } from "@agenteschat/client/lib/notice-from";
import { NOTICE_LEVELS, noticeGroups } from "@agenteschat/client/lib/notice-prefs";
import {
  Button,
  Card,
  CardHeader,
  Icon,
  OptionList,
  Section,
  SettingRow,
  SettingRows,
  Switch,
  Token,
  TokenList,
} from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingLine } from "@/components/Loading";
import { NoticeFromDialog, type NoticeSubject, useNoticeSubjects } from "@/components/NoticeFromDialog";
import { useOrg } from "@/components/org-context";
import { OpenThisMacButton } from "@/components/ThisMac";
import { useBrowserNotices } from "@/components/WebPush";
import { desktopHasSettingsLayer, inDesktopApp } from "@/lib/desktop";
import { useToast } from "@/lib/toast";

/** Kinds whose name says it all: no ⓘ beside them. */
const PLAIN: ReadonlySet<NoticeCategory> = new Set(["waiting", "tasks", "reactions", "computers"]);

/**
 * Configurações › Notificações (ADR 0071 §8): where notifications reach me (this browser, and the way to the apps),
 * how much notifies in one choice, then one switch per kind for this workspace, by who it is from. The inbox keeps
 * everything; these choose what becomes a push or a banner.
 */
export function NoticePrefsSection() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const prefs = useNoticePrefs(org.id);
  const set = useSetNoticePref(org.id);
  const failed = { onError: () => toast.show(t("noticePrefs.failed"), "error") };
  const browser = useBrowserNotices();
  const phones = prefs.data?.phones ?? 0;
  const navigate = useNavigate();

  return (
    <>
      <Card aria-labelledby="notice-where">
        <CardHeader id="notice-where" title={t("noticePrefs.whereTitle")} />
        <SettingRows>
          {browser.shown && !inDesktopApp() && (
            <SettingRow
              id="notice-browser"
              title={t("noticePrefs.browser")}
              hint={browser.blocked ? undefined : t("shell.browserNoticesHint")}
              status={browser.blocked && t("shell.browserNoticesBlocked")}
            >
              <Switch
                checked={browser.on}
                onCheckedChange={browser.change}
                disabled={browser.blocked || browser.busy}
                aria-label={t("noticePrefs.browser")}
              />
            </SettingRow>
          )}
          <SettingRow
            id="notice-apps"
            title={t("settings.section.download")}
            status={phones > 0 && t("noticePrefs.phoneOn")}
            onOpen={() =>
              void navigate({
                to: "/org/$orgId/settings/$section",
                params: { orgId: org.id, section: "download" },
              })
            }
          />
          {/* In the app its notifications are the app's own choice, made in its settings. The row names this computer
              by its system ("This PC", "This Mac"), as "This browser". */}
          {inDesktopApp() && desktopHasSettingsLayer() && (
            <SettingRow id="notice-mac" title={t("settings.thisDevice.title")} hint={t("noticePrefs.macHelp")}>
              <OpenThisMacButton section="app" focus="notifications">
                {t("settings.thisDevice.section.app")}
              </OpenThisMacButton>
            </SettingRow>
          )}
        </SettingRows>
      </Card>

      <Card aria-labelledby="notice-what">
        <CardHeader id="notice-what" title={t("noticePrefs.level.title")} subtitle={t("noticePrefs.mutedNote")} />
        {prefs.data ? (
          <NoticeLevelChoice prefs={prefs.data} />
        ) : prefs.isError ? (
          <ErrorState message={t("noticePrefs.loadFailed")} onRetry={() => void prefs.refetch()} />
        ) : (
          <LoadingLine width={320} />
        )}
      </Card>

      {prefs.data &&
        noticeGroups(prefs.data).map((g) => (
          <Card key={g.id} aria-labelledby={`notice-group-${g.id}`}>
            <CardHeader id={`notice-group-${g.id}`} title={t(`noticePrefs.group.${g.id}`)} />
            <SettingRows>
              {g.categories.map((c) => (
                <SettingRow
                  key={c.id}
                  id={`notice-${c.id}`}
                  title={t(`noticePrefs.category.${c.id}.title`)}
                  hint={PLAIN.has(c.id) ? undefined : t(`noticePrefs.category.${c.id}.help`)}
                >
                  <Switch
                    checked={c.on}
                    onCheckedChange={(on) => set.mutate({ category: c.id, on }, failed)}
                    aria-label={t(`noticePrefs.category.${c.id}.title`)}
                  />
                </SettingRow>
              ))}
            </SettingRows>
          </Card>
        ))}
    </>
  );
}

const LEVEL_ICONS = { people: "members", agents: "agent", all: "bell", chosen: "audiencePeople" } as const;

/** The ones picked shown by name; past them it counts, and the dialog has them all. */
const NAMED = 8;

/**
 * How much notifies, in one choice: a level, or only the people, roles and agents picked by name, in a dialog. Under it,
 * who they are and the way back to it.
 */
function NoticeLevelChoice({ prefs }: { prefs: NoticePrefs }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const setLevel = useSetNoticeLevel(org.id);
  const subjects = useNoticeSubjects();
  const [picking, setPicking] = useState(false);
  const { level, from } = prefs;
  // A server from before the levels has only the switches.
  if (level === undefined) return null;
  const levels = [...NOTICE_LEVELS, ...(from === undefined ? [] : (["chosen"] as const))];
  return (
    <>
      <OptionList
        layout="tiles"
        aria-label={t("noticePrefs.level.title")}
        value={level ?? ""}
        onValueChange={(to: NoticeLevel | "chosen" | "") => {
          if (to === "chosen") setPicking(true);
          else if (to) setLevel.mutate(to, { onError: () => toast.show(t("noticePrefs.failed"), "error") });
        }}
        options={levels.map((l) => ({
          value: l,
          title: t(`noticePrefs.level.${l}`),
          description: t(`noticePrefs.level.text.${l}`),
          leading: <Icon name={LEVEL_ICONS[l]} size={20} />,
        }))}
      />
      {level === null && <p className="small muted">{t("noticePrefs.level.custom")}</p>}
      {level === "chosen" && from && subjects && (
        <Section
          title={t("noticePrefs.from.title")}
          action={
            <Button size="sm" onClick={() => setPicking(true)}>
              {t("profile.audienceEdit")}
            </Button>
          }
        >
          <Picked who={subjects.filter((s) => inNoticeFrom(from, s.key))} />
        </Section>
      )}
      {picking && subjects && <NoticeFromDialog from={from} subjects={subjects} onClose={() => setPicking(false)} />}
    </>
  );
}

/** Who was picked, a face and a name each. */
function Picked({ who }: { who: NoticeSubject[] }) {
  const { t } = useTranslation();
  if (who.length === 0) return <span className="small muted">{t("noticePrefs.from.nobody")}</span>;
  // One left out alone takes no less room than its count.
  const named = who.length > NAMED + 1 ? who.slice(0, NAMED) : who;
  return (
    <TokenList label={t("noticePrefs.from.title")}>
      {named.map((s) => (
        <li key={s.key}>
          <Token leading={s.face("token")}>{s.name}</Token>
        </li>
      ))}
      {named.length < who.length && (
        <li>
          <Token>{t("notifications.namesMore", { count: who.length - named.length })}</Token>
        </li>
      )}
    </TokenList>
  );
}
