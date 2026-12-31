import type { WikiGitRun, WikiGitSync, WikiGitSyncResult } from "@agenteschat/client";
import { wikiGitError } from "@agenteschat/client/lib/errors";
import { clockAt, relativeTime } from "@agenteschat/client/lib/format";
import {
  conflictSaid,
  gitCommitUrl,
  gitHostName,
  repositoryFolder,
  runAuthors,
  syncedFolder,
  syncPlace,
  syncSaid,
  syncState,
  syncStateSaid,
  syncTimes,
  useWikiGitAction,
  useWikiGitActivity,
  useWikiGitMove,
  type WikiGitAction,
} from "@agenteschat/client/lib/wiki-git-sync";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  confirmAction,
  EmptyState,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  type HeaderMenuItem,
  type IconName,
  Notice,
  PageChip,
  ROW_ICON,
  SCREEN_X,
  Segmented,
  SheetTitle,
  SkeletonList,
  Text,
  useToast,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { openLink } from "../../links/open-link";
import { useFailed } from "../../routines/hooks";
import { Folded, Gap, moreAction, ReadOnlyNote, SettingsPage } from "../../settings/parts";
import { LoadFailed } from "../../shared/FirstUse";
import { useOrgId } from "../../shared/hooks";
import { successHaptic } from "../../shared/parts";
import { SheetHostProvider, useSheet } from "../../shared/SheetHost";
import { WaitingCard } from "../../shared/WaitingCard";
import { pathSaid } from "../logic";
import { openWikiGitConnect, openWikiGitJoin, openWikiGitSync, openWikiPage } from "../open";
import { CompareTray } from "./CompareTray";
import { PlanTray } from "./PlanTray";
import { HostLogo, SomeoneFace, SYNC_LOOK, useHowOften, useSomeoneName, useSyncPlaces } from "./parts";
import { useWikiGitHere } from "./useWikiGitHere";

/** What a connection is called: its folder, or the whole wiki. */
const useCalled = () => {
  const { t } = useTranslation();
  return ({ folder }: Pick<WikiGitSync, "folder">) => (folder ? pathSaid(folder) : syncedFolder(t, folder));
};

/**
 * The wiki's Git sync: one connection's own page or, with several folders connected, all of them, what waits for a
 * choice first. `at`: which one was asked for.
 */
export function WikiGitSyncScreen({ at }: { at?: string }) {
  const { t } = useTranslation();
  const called = useCalled();
  const { manages, syncs } = useWikiGitHere();
  const { data, error, refetch } = syncs;
  const several = !!data && data.length > 1;
  const sync = several ? data.find(({ id }) => id === at) : data?.[0];
  const title = t("wiki.gitSync.page");
  return (
    <SheetHostProvider>
      {!manages ? (
        <SettingsPage title={title}>
          <ReadOnlyNote />
        </SettingsPage>
      ) : sync ? (
        <Connected
          key={sync.id}
          sync={sync}
          title={several || sync.folder ? called(sync) : title}
          refresh={() => refetch()}
        />
      ) : several ? (
        <Connections syncs={data} refresh={() => refetch()} />
      ) : (
        <SettingsPage title={title}>
          {data ? (
            <EmptyState
              size="page"
              icon="gitPull"
              title={t("wiki.gitSync.title")}
              subtitle={t("wiki.gitSync.description")}
              action={
                <Button variant="primary" label={t("wiki.gitSync.connectGit")} onPress={() => openWikiGitConnect()} />
              }
            />
          ) : error ? (
            <LoadFailed error={error} onRetry={() => void refetch()} />
          ) : (
            <SkeletonList rows={4} />
          )}
        </SettingsPage>
      )}
    </SheetHostProvider>
  );
}

/** Each connected folder, where it goes and how it is, which opens its own page. */
function Connections({ syncs, refresh }: { syncs: WikiGitSync[]; refresh: () => Promise<unknown> }) {
  const { t, i18n } = useTranslation();
  const called = useCalled();
  return (
    <SettingsPage
      title={t("wiki.gitSync.page")}
      actions={[
        { icon: "plus", sf: "plus", label: t("wiki.gitSync.connectFolder"), onPress: () => openWikiGitConnect() },
      ]}
      onRefresh={refresh}
    >
      <ToChoose syncs={syncs} />
      <GroupedHeader>{t("wiki.gitSync.connectedFolders")}</GroupedHeader>
      <GroupedList>
        {syncs.map((sync) => {
          const state = syncState(sync);
          const when = state === "ok" && sync.lastSyncedAt;
          return (
            <GroupedRow
              key={sync.id}
              icon={sync.folder ? "drive" : "book"}
              label={called(sync)}
              labelLines={0}
              sub={syncPlace(sync)}
              subLines={0}
              value={when ? relativeTime(t, i18n.language, when) : syncStateSaid(t, sync)}
              {...(SYNC_LOOK[state].warn ? { valueTone: "amber" } : {})}
              chevron
              onPress={() => openWikiGitSync(sync.id)}
            />
          );
        })}
      </GroupedList>
    </SettingsPage>
  );
}

/** What changed on both sides, in one connection or in all of them, each compared and settled in a tray. */
function ToChoose({ syncs }: { syncs: WikiGitSync[] }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const nameOf = useSomeoneName();
  const all = syncs.flatMap((sync) => sync.conflicts.map((conflict) => ({ sync, conflict })));
  if (!all.length) return null;
  return (
    <>
      <GroupedHeader>{t("wiki.gitSync.toChoose")}</GroupedHeader>
      <GroupedList>
        {all.map(({ sync, conflict }) => {
          const { id, title } = conflict;
          const host = gitHostName(sync.host);
          return (
            <GroupedRow
              key={id}
              icon="doc"
              label={title}
              labelLines={0}
              sub={conflictSaid(t, i18n.language, conflict, host, nameOf)}
              subLines={0}
              chevron
              disabled={sync.running}
              onPress={() =>
                sheet.open(<CompareTray id={id} title={title} host={host} onJoin={() => openWikiGitJoin(id)} />)
              }
            />
          );
        })}
      </GroupedList>
    </>
  );
}

function Connected({ sync, title, refresh }: { sync: WikiGitSync; title: string; refresh: () => Promise<unknown> }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const often = useHowOften();
  const action = useWikiGitAction(useOrgId());
  const { target, gone, input } = useWikiGitMove(useOrgId(), sync);
  const places = useSyncPlaces(target);
  const busy = action.isPending || sync.running;
  const { host, repoPath, branch, directory, folder, url, limited, sharesLimited, lastError } = sync;
  /** Its folder was limited after it was connected: nobody agreed to send it yet. */
  const held = limited && !sharesLimited;
  const submit = (
    command: WikiGitAction,
    said: (result: WikiGitSyncResult | null | undefined) => string,
    then?: () => void,
  ) =>
    void action.mutateAsync(command).then((result) => {
      successHaptic();
      toast({ title: said(result) });
      then?.();
    }, failed);

  // Another place asks first: what it would do is shown before anything goes.
  const move = (to: Partial<typeof input>) =>
    sheet.open(
      <PlanTray
        input={{ ...input, ...to }}
        title={t(held ? "wiki.gitSync.planTitle" : "wiki.gitSync.moveTitle")}
        go={t(held ? "wiki.gitSync.sendAnyway" : "wiki.gitSync.switch")}
        done={t(held ? "wiki.gitSync.sending" : "wiki.gitSync.switched")}
      />,
    );
  const chooseBranch = () =>
    places.chooseBranch(gone ? "" : branch, (to) => {
      if (to !== branch || gone) move({ branch: to, createBranch: !target.known.includes(to) || undefined });
    });
  const disconnect = () =>
    confirmAction({
      title: t("wiki.gitSync.disconnectFrom", { repository: repoPath }),
      text: t("wiki.gitSync.disconnectHint"),
      action: t("wiki.gitSync.disconnect"),
      onConfirm: () => submit({ type: "disconnect", sync: sync.id }, () => t("wiki.gitSync.disconnected")),
    });
  const items: HeaderMenuItem[] = [
    { icon: "plus", sf: "plus", label: t("wiki.gitSync.connectAnother"), onPress: () => openWikiGitConnect() },
    ...(url
      ? [
          {
            icon: "link",
            sf: "safari",
            label: t("wiki.gitSync.openOnHost", { host: gitHostName(host) }),
            onPress: () => openLink(url),
          } satisfies HeaderMenuItem,
        ]
      : []),
    {
      icon: "plug",
      sf: "trash",
      label: t("wiki.gitSync.disconnect"),
      destructive: true,
      section: "out",
      disabled: busy,
      onPress: disconnect,
    },
  ];
  const menu = moreAction(title, items, { label: t("wiki.gitSync.more"), cancel: t("common.cancel") });
  return (
    <SettingsPage
      title={title}
      subtitle={busy ? t("wiki.gitSync.running") : syncTimes(t, i18n.language, sync)}
      chips={
        <PageChip
          label={repoPath}
          leading={<HostLogo host={host} />}
          {...(url
            ? {
                onPress: () => openLink(url),
                said: `${repoPath}, ${t("wiki.gitSync.openOnHost", { host: gitHostName(host) })}`,
              }
            : {})}
        />
      }
      {...(menu ? { actions: [menu] } : {})}
      onRefresh={refresh}
      bottom={
        <Button
          wide
          variant="primary"
          label={t("wiki.gitSync.syncNow")}
          loading={busy}
          disabled={gone && !busy}
          onPress={() =>
            submit({ type: "run", sync: sync.id }, (did) => (did && syncSaid(t, did)) || t("wiki.gitSync.upToDate"))
          }
        />
      }
    >
      {gone ? (
        <Card
          title={t("wiki.gitSync.branchGone", { branch, repository: repoPath })}
          text={t("wiki.gitSync.branchGoneHint")}
          label={t("wiki.gitSync.chooseBranch")}
          onPress={chooseBranch}
        />
      ) : lastError && !busy ? (
        <Notice tone="danger" icon="alert" style={styles.card}>
          {wikiGitError(t, lastError)}
        </Notice>
      ) : null}
      {held && !gone ? (
        <Card
          title={t("wiki.gitSync.heldTitle", { folder: pathSaid(folder) })}
          text={t("wiki.gitSync.heldText")}
          label={t("wiki.gitSync.seeChanges")}
          onPress={() => move({})}
        />
      ) : null}
      <ToChoose syncs={[sync]} />
      <Folded label={t("connectorUse.advanced")}>
        <Gap />
        <GroupedList>
          {gone ? null : (
            <GroupedRow
              label={t("wiki.gitSync.branch")}
              value={branch}
              menu
              disabled={busy || !target.branches.isSuccess}
              onPress={chooseBranch}
            />
          )}
          <GroupedRow
            label={t("wiki.gitSync.directory")}
            value={repositoryFolder(t, directory)}
            menu
            disabled={busy || gone || !target.branches.isSuccess}
            onPress={() => places.chooseFolder(directory, (to) => to !== directory && move({ directory: to }))}
          />
          <GroupedRow
            label={t("wiki.gitSync.how")}
            value={often.said(sync.enabled ? sync.intervalMinutes : 0)}
            menu
            disabled={action.isPending}
            onPress={() =>
              void often.choose(sync.enabled ? sync.intervalMinutes : 0, (minutes) =>
                submit({ type: "interval", sync, minutes }, () => t("common.saved")),
              )
            }
          />
        </GroupedList>
      </Folded>
      <Activity sync={sync} />
    </SettingsPage>
  );
}

/** What stopped it and the way on, before the rest of the page. */
function Card({ title, text, label, onPress }: { title: string; text: string; label: string; onPress: () => void }) {
  return (
    <View style={styles.card}>
      <WaitingCard title={title} titleLines={0} action={{ label, onPress }}>
        <Text variant="small" tone="muted">
          {text}
        </Text>
      </WaitingCard>
    </View>
  );
}

type Shown = "all" | "failed";

/** What went each way, the last first. */
function Activity({ sync }: { sync: WikiGitSync }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const [show, setShow] = useState<Shown>("all");
  const failed = show === "failed";
  const activity = useWikiGitActivity(useOrgId(), sync.id, failed);
  const runs = activity.data?.pages.flatMap((page) => page.runs) ?? [];
  const waiting = failed ? 0 : sync.pendingCount;
  return (
    <>
      <GroupedHeader>{t("wiki.gitSync.activity")}</GroupedHeader>
      <View style={styles.views}>
        <Segmented
          wide
          items={[
            { key: "all", label: t("wiki.gitSync.showAll") },
            { key: "failed", label: t("wiki.gitSync.showFailed") },
          ]}
          value={show}
          onChange={(key) => setShow(key as Shown)}
        />
      </View>
      {activity.isPending ? (
        <SkeletonList rows={3} />
      ) : activity.isError && !activity.data ? (
        <LoadFailed error={activity.error} onRetry={() => void activity.refetch()} />
      ) : (
        <GroupedList>
          {waiting > 0 ? (
            <GroupedRow
              icon="clock"
              label={t("wiki.gitSync.pending", { count: waiting })}
              labelLines={0}
              chevron
              onPress={() => sheet.open(<Pending sync={sync} />)}
            />
          ) : null}
          {runs.map((run) => {
            const [first] = run.error ? [] : runAuthors(run.files);
            return (
              <GroupedRow
                key={run.id}
                {...(first
                  ? { logo: <SomeoneFace by={first} size={ROW_ICON} /> }
                  : { icon: run.error ? ("alert" as const) : ("swap" as const) })}
                label={run.error ? t("wiki.gitSync.failedRuns", { count: run.times }) : syncSaid(t, run)}
                labelLines={0}
                {...(run.error ? { sub: wikiGitError(t, run.error), subLines: 0 } : {})}
                value={relativeTime(t, i18n.language, run.lastAt)}
                chevron
                onPress={() => sheet.open(<Ran run={run} sync={sync} />)}
              />
            );
          })}
          {!runs.length && !waiting ? (
            <GroupedRow label={t(failed ? "wiki.gitSync.noFailures" : "wiki.gitSync.noActivity")} faint />
          ) : null}
          {activity.hasNextPage ? (
            <GroupedRow
              icon="down"
              label={t("audit.loadMore")}
              disabled={activity.isFetchingNextPage}
              onPress={() => void activity.fetchNextPage()}
            />
          ) : null}
        </GroupedList>
      )}
      <Gap />
    </>
  );
}

const WAYS: Record<WikiGitRun["files"][number]["way"], IconName> = {
  in: "down",
  out: "up",
  differs: "swap",
  moved: "right",
};

/** One sync: what it did and when, and each file with who changed it. */
function Ran({ run, sync }: { run: WikiGitRun; sync: WikiGitSync }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const nameOf = useSomeoneName();
  const clock = (at: string) => clockAt(i18n.language, at);
  const url = run.commit && gitCommitUrl(sync, run.commit);
  if (run.error)
    return (
      <>
        <SheetTitle
          title={t("wiki.gitSync.failedRuns", { count: run.times })}
          subtitle={
            run.times > 1
              ? t("wiki.gitSync.tries", { count: run.times, first: clock(run.at), last: clock(run.lastAt) })
              : clock(run.at)
          }
        />
        <Text variant="body">{wikiGitError(t, run.error)}</Text>
      </>
    );
  return (
    <>
      <SheetTitle title={syncSaid(t, run)} subtitle={clock(run.lastAt)} />
      <GroupedList>
        {run.files.map(({ way, path, slug, by }) => (
          <GroupedRow
            key={`${way}:${path}`}
            icon={WAYS[way]}
            label={path}
            labelLines={0}
            {...(by ? { sub: nameOf(by) } : {})}
            {...(slug ? { chevron: true, onPress: () => sheet.close(() => openWikiPage(slug)) } : {})}
          />
        ))}
      </GroupedList>
      {url ? (
        <GroupedList>
          <GroupedRow
            icon="link"
            label={t("wiki.gitSync.commit", { commit: run.commit?.slice(0, 7) })}
            chevron
            onPress={() => openLink(url)}
          />
        </GroupedList>
      ) : null}
    </>
  );
}

/** The pages that go on the next sync. */
function Pending({ sync: { pending, pendingCount } }: { sync: WikiGitSync }) {
  const { t } = useTranslation();
  const more = pendingCount - pending.length;
  return (
    <>
      <SheetTitle title={t("wiki.gitSync.pending", { count: pendingCount })} />
      <GroupedList>
        {pending.map(({ id, title, folder }) => (
          <GroupedRow key={id} icon="doc" label={title} labelLines={0} {...(folder ? { sub: pathSaid(folder) } : {})} />
        ))}
        {more > 0 ? <GroupedRow label={t("wiki.gitSync.andMore", { count: more })} faint /> : null}
      </GroupedList>
    </>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: SCREEN_X, marginTop: SPACE[4] },
  views: { marginHorizontal: SCREEN_X, paddingBottom: SPACE[3] },
});
