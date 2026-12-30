import type { WikiGitConflict, WikiGitRun, WikiGitSync, WikiGitSyncResult } from "@agenteschat/client";
import { errorText, wikiGitError } from "@agenteschat/client/lib/errors";
import { clockAt, relativeTime } from "@agenteschat/client/lib/format";
import {
  conflictSaid,
  gitCommitUrl,
  gitHostName,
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
  useWikiGitSyncs,
  type WikiGitAction,
} from "@agenteschat/client/lib/wiki-git-sync";
import { pathSaid } from "@agenteschat/client/lib/wiki-places";
import {
  Button,
  Dialog,
  DialogFooter,
  Disclosure,
  EmptyState,
  GroupHeading,
  Icon,
  MenuItem,
  MenuSeparator,
  MoreMenu,
  Notice,
  PageHeader,
  Segmented,
  SettingRow,
} from "@agenteschat/ui";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { WikiLink } from "./WikiActions";
import { Tile, WikiGitCheck } from "./WikiGitCheck";
import { WikiGitCompare } from "./WikiGitCompare";
import {
  BranchSelect,
  FolderSelect,
  HostMark,
  SomeoneFace,
  SYNC_LOOK,
  useSomeoneName,
  WhenSelect,
} from "./WikiGitParts";
import { WikiCrumbs } from "./WikiPlaces";

/**
 * The wiki's Git sync: one connection's own page or, with several folders connected, all of them, what waits for a
 * choice first. `at`: which one the address names.
 */
export function WikiGitPage({ at, onConnect }: { at?: string; onConnect: (folder?: string) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data: syncs, isPending, error, refetch } = useWikiGitSyncs(org.id);
  const several = !!syncs && syncs.length > 1;
  const sync = several ? syncs.find(({ id }) => id === at) : syncs?.[0];
  const git = t("wiki.gitSync.git");
  return (
    <div className="wiki-view wiki-git">
      {several && sync ? (
        <WikiCrumbs folder="" over={<WikiLink to={{ at: "git" }}>{git}</WikiLink>} />
      ) : (
        <WikiCrumbs folder="" here={git} />
      )}
      {sync ? (
        <Connected
          key={sync.id}
          sync={sync}
          title={several || sync.folder ? syncedFolder(t, sync.folder) : t("wiki.gitSync.page")}
          onConnect={onConnect}
        />
      ) : several ? (
        <Connections syncs={syncs} onConnect={onConnect} />
      ) : (
        <>
          <PageHeader title={t("wiki.gitSync.page")} />
          {isPending ? (
            <LoadingList count={4} avatar={false} />
          ) : error ? (
            <ErrorState error={error} onRetry={() => void refetch()} />
          ) : (
            <EmptyState
              size="page"
              icon="gitPull"
              title={t("wiki.gitSync.title")}
              actions={
                <Button variant="primary" onClick={() => onConnect()}>
                  {t("wiki.gitSync.connectGit")}
                </Button>
              }
            >
              {t("wiki.gitSync.description")}
            </EmptyState>
          )}
        </>
      )}
    </div>
  );
}

/** Each connected folder, where it goes and how it is, which opens its own page. */
function Connections({ syncs, onConnect }: { syncs: WikiGitSync[]; onConnect: () => void }) {
  const { t, i18n } = useTranslation();
  return (
    <>
      <PageHeader
        title={t("wiki.gitSync.page")}
        actions={
          <Button icon="plus" onClick={() => onConnect()}>
            {t("wiki.gitSync.connectFolder")}
          </Button>
        }
      />
      <div className="ac-groups">
        <ToChoose syncs={syncs} />
        <section aria-labelledby="wiki-git-folders">
          <GroupHeading id="wiki-git-folders" title={t("wiki.gitSync.connectedFolders")} />
          <ul className="wiki-mini">
            {syncs.map((sync) => {
              const state = syncState(sync);
              const { icon, warn } = SYNC_LOOK[state];
              const when = state === "ok" && sync.lastSyncedAt;
              return (
                <li key={sync.id}>
                  <WikiLink to={{ at: "git", sync: sync.id }} className="wiki-mini__row">
                    <Icon name={sync.folder ? "drive" : "book"} size={18} tone="ink2" />
                    <span className="wiki-mini__text ac-actline">
                      <span>
                        <b>{sync.folder ? pathSaid(sync.folder) : syncedFolder(t, sync.folder)}</b>
                        <small className="wiki-git-repo">
                          <HostMark host={sync.host} />
                          <span>{syncPlace(sync)}</span>
                        </small>
                      </span>
                      <span className="wiki-mini__end wiki-git-state" data-warn={warn}>
                        <Icon name={icon} size={14} tone={warn ? "warn" : "faint"} />
                        {when ? relativeTime(t, i18n.language, when) : syncStateSaid(t, sync)}
                      </span>
                    </span>
                  </WikiLink>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </>
  );
}

/** What changed on both sides, in one connection or in all of them, each compared and settled over the page. */
function ToChoose({ syncs }: { syncs: WikiGitSync[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const action = useWikiGitAction(org.id);
  const [comparing, setComparing] = useState<string>();
  const all = syncs.flatMap((sync) => sync.conflicts.map((conflict) => ({ sync, conflict })));
  const open = all.find(({ conflict }) => conflict.id === comparing);
  const close = () => setComparing(undefined);
  if (!all.length) return null;
  return (
    <section aria-labelledby="wiki-git-choose">
      <GroupHeading id="wiki-git-choose" title={t("wiki.gitSync.toChoose")} />
      <ul className="wiki-mini">
        {all.map(({ sync, conflict }) => (
          <ConflictRow
            key={conflict.id}
            conflict={conflict}
            place={syncs.length > 1 ? sync.repoPath : undefined}
            host={gitHostName(sync.host)}
            onCompare={() => setComparing(conflict.id)}
          />
        ))}
      </ul>
      {open && (
        <WikiGitCompare
          key={open.conflict.id}
          conflict={open.conflict}
          host={gitHostName(open.sync.host)}
          busy={action.isPending || open.sync.running}
          onClose={close}
          onChoose={(resolution, said) =>
            action.mutate(
              { type: "resolve", id: open.conflict.id, resolution },
              {
                onSuccess: () => {
                  close();
                  toast.show(said, "success");
                },
                onError: (error) => toast.show(errorText(t, error), "error"),
              },
            )
          }
        />
      )}
    </section>
  );
}

type Doing = "switch" | "disconnect";

function Connected({ sync, title, onConnect }: { sync: WikiGitSync; title: string; onConnect: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const action = useWikiGitAction(org.id);
  const busy = action.isPending || sync.running;
  const move = useWikiGitMove(org.id, sync);
  const { target, gone } = move;
  const [doing, setDoing] = useState<Doing | null>(null);
  const host = gitHostName(sync.host);
  const submit = (
    command: WikiGitAction,
    said: (result: WikiGitSyncResult | null | undefined) => string,
    done?: () => void,
  ) =>
    action.mutate(command, {
      onSuccess: (result) => {
        done?.();
        toast.show(said(result), "success");
      },
      onError: (error) => toast.show(errorText(t, error), "error"),
    });
  const close = () => {
    setDoing(null);
    target.reset();
  };
  // Picking another place asks first: what it would do is shown before anything goes.
  const asking = {
    ...target,
    setBranch: (branch: string) => {
      if (branch === sync.branch) return;
      target.setBranch(branch);
      setDoing("switch");
    },
    setFolder: (folder: string) => {
      if (folder === sync.directory) return;
      target.setFolder(folder);
      setDoing("switch");
    },
  };
  const row = (title: string, control: (label: string) => ReactNode) => (
    <SettingRow title={title}>{control(title)}</SettingRow>
  );
  /** Its folder was limited after it was connected: nobody agreed to send it yet. */
  const held = sync.limited && !sync.sharesLimited;
  return (
    <>
      <PageHeader
        title={title}
        metaLive
        meta={
          <span className="wiki-facts">
            <span className="wiki-git-repo">
              <HostMark host={sync.host} />
              <span>{sync.repoPath}</span>
            </span>
            <span>{busy ? t("wiki.gitSync.running") : syncTimes(t, i18n.language, sync)}</span>
          </span>
        }
        actions={
          <>
            <Button
              icon="refresh"
              loading={busy}
              disabled={busy || gone}
              onClick={() =>
                submit({ type: "run", sync: sync.id }, (did) => (did && syncSaid(t, did)) || t("wiki.gitSync.upToDate"))
              }
            >
              {t("wiki.gitSync.syncNow")}
            </Button>
            <MoreMenu label={t("wiki.gitSync.more")} title={t("common.more")} plain>
              <MenuItem icon="plus" onSelect={() => onConnect()}>
                {t("wiki.gitSync.connectAnother")}
              </MenuItem>
              {sync.url && (
                <MenuItem icon="external" onSelect={() => window.open(sync.url ?? "", "_blank", "noopener")}>
                  {t("wiki.gitSync.openOnHost", { host })}
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem icon="plug" danger disabled={busy} onSelect={() => setDoing("disconnect")}>
                {t("wiki.gitSync.disconnect")}
              </MenuItem>
            </MoreMenu>
          </>
        }
      />
      <div className="ac-groups">
        {gone ? (
          <section className="wiki-git-fix">
            <Notice
              tone="warn"
              icon="alert"
              title={t("wiki.gitSync.branchGone", { branch: sync.branch, repository: sync.repoPath })}
            >
              {t("wiki.gitSync.branchGoneHint")}
            </Notice>
            <div className="wiki-git-fix__row">
              <BranchSelect target={target} value={target.picked.branch} label={t("wiki.gitSync.branch")} />
              <Button variant="primary" disabled={!target.picked.branch || busy} onClick={() => setDoing("switch")}>
                {t("wiki.gitSync.seeChanges")}
              </Button>
            </div>
          </section>
        ) : (
          sync.lastError &&
          !busy && (
            <Notice tone="warn" icon="alert">
              {wikiGitError(t, sync.lastError)}
            </Notice>
          )
        )}
        {held && (
          <Notice
            tone="warn"
            icon="lock"
            title={t("wiki.gitSync.heldTitle", { folder: sync.folder })}
            action={
              <Button size="sm" disabled={busy || gone} onClick={() => setDoing("switch")}>
                {t("wiki.gitSync.seeChanges")}
              </Button>
            }
          >
            {t("wiki.gitSync.heldText")}
          </Notice>
        )}
        <ToChoose syncs={[sync]} />
        <div className="wiki-git-card">
          <Disclosure face={<Tile icon="settings" />} summary={t("connectorUse.advanced")}>
            <div className="wiki-git-rows">
              {!gone &&
                row(t("wiki.gitSync.branch"), (label) => (
                  <BranchSelect size="sm" target={asking} value={target.branch} label={label} />
                ))}
              {row(t("wiki.gitSync.directory"), (label) => (
                <FolderSelect size="sm" target={gone ? target : asking} label={label} />
              ))}
              {row(t("wiki.gitSync.how"), (label) => (
                <WhenSelect
                  size="sm"
                  label={label}
                  disabled={action.isPending}
                  minutes={sync.enabled ? sync.intervalMinutes : 0}
                  onChange={(minutes) => submit({ type: "interval", sync, minutes }, () => t("common.saved"))}
                />
              ))}
            </div>
          </Disclosure>
        </div>
        <Activity sync={sync} />
      </div>
      {doing === "switch" && (
        <Dialog
          open
          onOpenChange={(open) => !open && close()}
          title={t(held ? "wiki.gitSync.planTitle" : "wiki.gitSync.moveTitle")}
          description={t("wiki.gitSync.nothingYet")}
        >
          <WikiGitCheck
            orgId={org.id}
            host={sync.host}
            input={move.input}
            busy={busy}
            back={{ label: t("common.cancel"), onBack: close }}
            go={{
              label: t(held ? "wiki.gitSync.sendAnyway" : "wiki.gitSync.switch"),
              onGo: (shareLimited) =>
                submit(
                  { type: "connect", input: { ...move.input, shareLimited } },
                  () => t(held ? "wiki.gitSync.sending" : "wiki.gitSync.switched"),
                  close,
                ),
            }}
          />
        </Dialog>
      )}
      {doing === "disconnect" && (
        <Dialog
          open
          size="sm"
          onOpenChange={(open) => !open && close()}
          title={t("wiki.gitSync.disconnectFrom", { repository: sync.repoPath })}
          description={t("wiki.gitSync.disconnectHint")}
        >
          <DialogFooter>
            <Button onClick={close}>{t("common.cancel")}</Button>
            <Button
              variant="danger"
              loading={action.isPending}
              disabled={busy}
              onClick={() => submit({ type: "disconnect", sync: sync.id }, () => t("wiki.gitSync.disconnected"))}
            >
              {t("wiki.gitSync.disconnect")}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </>
  );
}

function ConflictRow({
  conflict,
  place,
  host,
  onCompare,
}: {
  conflict: WikiGitConflict;
  /** Its repository, beside others'. */
  place?: string;
  host: string;
  onCompare: () => void;
}) {
  const { t, i18n } = useTranslation();
  const name = useSomeoneName();
  const { title } = conflict;
  return (
    <li className="wiki-mini__row">
      <Icon name="document" size={18} tone="ink2" />
      <span className="wiki-mini__text ac-actline">
        <span>
          <b>{title}</b>
          {place && <small>{place}</small>}
          <small>{conflictSaid(t, i18n.language, conflict, host, name)}</small>
        </span>
        <Button size="sm" onClick={onCompare} aria-label={t("wiki.gitSync.compareOne", { title })}>
          {t("wiki.gitSync.compare")}
        </Button>
      </span>
    </li>
  );
}

function Activity({ sync }: { sync: WikiGitSync }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const [show, setShow] = useState<"all" | "failed">("all");
  const failed = show === "failed";
  const activity = useWikiGitActivity(org.id, sync.id, failed);
  const runs = activity.data?.pages.flatMap((page) => page.runs) ?? [];
  const waiting = failed ? 0 : sync.pendingCount;
  return (
    <section aria-labelledby="wiki-git-activity">
      <GroupHeading
        id="wiki-git-activity"
        title={t("wiki.gitSync.activity")}
        aside={
          <Segmented
            size="sm"
            label={t("wiki.gitSync.activity")}
            value={show}
            onValueChange={setShow}
            options={[
              { value: "all", label: t("wiki.gitSync.showAll") },
              { value: "failed", label: t("wiki.gitSync.showFailed") },
            ]}
          />
        }
      />
      {activity.isPending ? (
        <LoadingList count={3} />
      ) : activity.isError && !activity.data ? (
        <ErrorState error={activity.error} onRetry={() => void activity.refetch()} />
      ) : !runs.length && !waiting ? (
        <p className="wiki-mini wiki-mini__none">{t(failed ? "wiki.gitSync.noFailures" : "wiki.gitSync.noActivity")}</p>
      ) : (
        <div className="wiki-git-card">
          {waiting > 0 && (
            <Disclosure face={<Tile icon="clock" />} summary={t("wiki.gitSync.pending", { count: waiting })}>
              <ul className="wiki-git-files">
                {sync.pending.map(({ id, folder, title }) => (
                  <li key={id}>{[folder, title].filter(Boolean).join("/")}</li>
                ))}
                {waiting > sync.pending.length && (
                  <li>{t("wiki.gitSync.andMore", { count: waiting - sync.pending.length })}</li>
                )}
              </ul>
            </Disclosure>
          )}
          {runs.map((run) => (
            <Run key={run.id} run={run} sync={sync} />
          ))}
        </div>
      )}
      {activity.hasNextPage && (
        <div className="wiki-git-more">
          <Button loading={activity.isFetchingNextPage} onClick={() => void activity.fetchNextPage()}>
            {t("audit.loadMore")}
          </Button>
        </div>
      )}
    </section>
  );
}

const WAYS = { in: "arrowDown", out: "arrowUp", differs: "swap", moved: "arrowRight" } as const;

/** One sync: who is behind it, what it did and when, its files inside. */
function Run({ run, sync }: { run: WikiGitRun; sync: WikiGitSync }) {
  const { t, i18n } = useTranslation();
  const name = useSomeoneName();
  const [first] = runAuthors(run.files);
  const url = run.commit && gitCommitUrl(sync, run.commit);
  const clock = (at: string) => clockAt(i18n.language, at);
  return (
    <Disclosure
      face={
        run.error || !first ? (
          <Tile icon={run.error ? "alert" : "swap"} warn={!!run.error} />
        ) : (
          <SomeoneFace by={first} />
        )
      }
      summary={run.error ? t("wiki.gitSync.failedRuns", { count: run.times }) : syncSaid(t, run)}
      meta={run.error ? <span className="wiki-git-quiet">{wikiGitError(t, run.error)}</span> : undefined}
      end={<span className="wiki-git-quiet">{relativeTime(t, i18n.language, run.lastAt)}</span>}
    >
      {run.error ? (
        <p className="wiki-git-note">
          {run.times > 1
            ? t("wiki.gitSync.tries", { count: run.times, first: clock(run.at), last: clock(run.lastAt) })
            : clock(run.at)}
        </p>
      ) : (
        <ul className="wiki-git-files">
          {run.files.map(({ way, path, slug, by }) => (
            <li key={`${way}:${path}`}>
              <Icon name={WAYS[way]} size={14} />
              {slug ? <WikiLink to={{ at: "page", slug }}>{path}</WikiLink> : <span>{path}</span>}
              {by && <small>{name(by)}</small>}
            </li>
          ))}
          {url && (
            <li>
              <Icon name="external" size={14} />
              <a href={url} target="_blank" rel="noreferrer">
                {t("wiki.gitSync.commit", { commit: run.commit?.slice(0, 7) })}
              </a>
            </li>
          )}
        </ul>
      )}
    </Disclosure>
  );
}
