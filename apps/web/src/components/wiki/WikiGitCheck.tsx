import type { WikiGitHost, WikiGitPreview, WikiGitSome, WikiGitSyncInput } from "@agenteschat/client";
import { repositoryFolder, syncedFolder, useWikiGitPreview } from "@agenteschat/client/lib/wiki-git-sync";
import { Button, DialogBody, DialogFooter, Disclosure, Icon, type IconName, Notice } from "@agenteschat/ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { HostMark } from "./WikiGitParts";

/**
 * The step before anything is written: where the wiki goes and what would go each way, read from both sides now. The
 * same for a first connection and for another branch or folder.
 */
export function WikiGitCheck({
  orgId,
  host,
  input,
  busy,
  back,
  go,
}: {
  orgId: string;
  host: WikiGitHost;
  input: WikiGitSyncInput;
  busy: boolean;
  back: { label: string; onBack: () => void };
  /** `shareLimited`: they go knowing that the folder is limited here, and the repository is read by others. */
  go: { label: string; onGo: (shareLimited?: true) => void };
}) {
  const { t } = useTranslation();
  const plan = useWikiGitPreview(orgId, input);
  const folder = repositoryFolder(t, input.directory ?? "");
  return (
    <>
      <DialogBody>
        <p className="wiki-git-path">
          {input.folder && (
            <span className="ac-iconline">
              <Icon name="drive" size={16} />
              <b>{syncedFolder(t, input.folder)}</b>
            </span>
          )}
          <span className="ac-iconline">
            <HostMark host={host} />
            <b>{input.repoPath}</b>
          </span>
          <span className="ac-iconline">
            <Icon name="pullRequest" size={16} />
            <span>{input.createBranch ? `${input.branch} (${t("wiki.gitSync.newOne")})` : input.branch}</span>
          </span>
          <span className="ac-iconline">
            <Icon name="drive" size={16} />
            <span>{folder}</span>
          </span>
        </p>
        {plan.isPending ? (
          <LoadingList count={3} avatar={false} />
        ) : plan.isError ? (
          <ErrorState error={plan.error} onRetry={() => void plan.refetch()} />
        ) : (
          <>
            {plan.data.limited && (
              <Notice tone="warn" icon="lock">
                {t("wiki.gitSync.limitedNotice", { folder: input.folder, repository: input.repoPath })}
              </Notice>
            )}
            {plan.data.leaves && (
              <p className="wiki-git-new ac-iconline">
                <Icon name="swap" size={16} />
                <span>
                  {t("wiki.gitSync.planLeaves", {
                    count: plan.data.leaves.count,
                    repository: plan.data.leaves.repoPath,
                  })}
                </span>
              </p>
            )}
            <Plan {...plan.data} />
          </>
        )}
      </DialogBody>
      <DialogFooter>
        <Button disabled={busy} onClick={back.onBack}>
          {back.label}
        </Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={busy || !plan.isSuccess}
          onClick={() => go.onGo(plan.data?.limited || undefined)}
        >
          {go.label}
        </Button>
      </DialogFooter>
    </>
  );
}

function Plan({ sent, received, differ, kept }: WikiGitPreview) {
  const { t } = useTranslation();
  if (!sent.count && !received.count && !differ.count && !kept.count)
    return (
      <p className="wiki-git-same ac-iconline">
        <Icon name="check" tone="ok" />
        <span>{t("wiki.gitSync.planNone")}</span>
      </p>
    );
  const pages = (count: number) => t("wiki.pageCount", { count });
  return (
    <div className="wiki-git-plan">
      <Part icon="arrowUp" title={t("wiki.gitSync.planSent")} end={pages(sent.count)} of={sent} />
      <Part
        icon="arrowDown"
        title={t("wiki.gitSync.planReceived")}
        end={t("wiki.gitSync.files", { count: received.count })}
        of={received}
      />
      <Part
        icon="swap"
        title={t("wiki.gitSync.planDiffer")}
        end={pages(differ.count)}
        of={differ}
        note={t("wiki.gitSync.planDifferHint")}
        titles
      />
      <Part
        icon="lock"
        title={t("wiki.gitSync.planKept")}
        end={pages(kept.count)}
        of={kept}
        note={t("wiki.gitSync.planKeptHint")}
        titles
      />
    </div>
  );
}

function Part({
  icon,
  title,
  end,
  of: { count, some },
  note,
  titles,
}: {
  icon: IconName;
  title: string;
  end: string;
  of: WikiGitSome;
  note?: string;
  /** By the page's title, for what isn't a file there. */
  titles?: boolean;
}) {
  const { t } = useTranslation();
  if (!count) return null;
  const more = count - some.length;
  return (
    <Disclosure face={<Tile icon={icon} />} summary={title} end={<span className="wiki-git-quiet">{end}</span>}>
      {note && <p className="wiki-git-note">{note}</p>}
      <ul className="wiki-git-files">
        {some.map((item) => (
          <li key={`${item.path}/${item.title}`}>{titles ? item.title : item.path}</li>
        ))}
        {more > 0 && <li>{t("wiki.gitSync.andMore", { count: more })}</li>}
      </ul>
    </Disclosure>
  );
}

export const Tile = ({ icon, warn }: { icon: IconName; warn?: boolean }): ReactNode => (
  <span className="wiki-git-tile">
    <Icon name={icon} size={16} tone={warn ? "warn" : undefined} />
  </span>
);
