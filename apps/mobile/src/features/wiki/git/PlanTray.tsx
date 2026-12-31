import type { WikiGitPreview, WikiGitSome, WikiGitSyncInput } from "@agenteschat/client";
import {
  repositoryFolder,
  syncedFolder,
  useWikiGitAction,
  useWikiGitPreview,
} from "@agenteschat/client/lib/wiki-git-sync";
import { useTranslation } from "react-i18next";
import {
  Button,
  GroupedFooter,
  GroupedList,
  GroupedRow,
  type IconName,
  Locked,
  Notice,
  SheetFoot,
  SheetTitle,
  SkeletonList,
  Text,
  useSheetWay,
  useToast,
} from "@/ui";
import { useFailed } from "../../routines/hooks";
import { Gap } from "../../settings/parts";
import { LoadFailed } from "../../shared/FirstUse";
import { useHoldWhileBusy } from "../../shared/hold-screen";
import { useOrgId } from "../../shared/hooks";
import { successHaptic } from "../../shared/parts";
import { useSheet } from "../../shared/SheetHost";
import { pathSaid } from "../logic";

/**
 * The step before anything is written: where the wiki goes and what would go each way, read from both sides now. The
 * same for a first connection, for another branch or folder, and for a folder that was limited meanwhile.
 */
export function PlanTray({
  input,
  title,
  go,
  done,
  onDone,
}: {
  input: WikiGitSyncInput;
  title: string;
  /** The button's word, and what is said once it went. */
  go: string;
  done: string;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const plan = useWikiGitPreview(orgId, input);
  const action = useWikiGitAction(orgId);
  const went = useHoldWhileBusy(action.isPending);
  const { folder, repoPath, branch, createBranch, directory } = input;
  // They go knowing that the folder is limited here, and the repository is read by others.
  const connect = () =>
    void action
      .mutateAsync({ type: "connect", input: { ...input, shareLimited: plan.data?.limited || undefined } })
      .then(() => {
        successHaptic();
        toast({ title: done });
        went(() => sheet.close(onDone));
      }, failed);
  return (
    <>
      <SheetTitle title={title} subtitle={t("wiki.gitSync.nothingYet")} />
      <Locked when={action.isPending}>
        <GroupedList>
          <GroupedRow
            label={t("wiki.gitSync.wikiFolder")}
            value={folder ? pathSaid(folder) : syncedFolder(t, "")}
            wholeValue
          />
          <GroupedRow label={t("wiki.gitSync.repository")} value={repoPath} wholeValue />
          <GroupedRow
            label={t("wiki.gitSync.branch")}
            value={createBranch ? `${branch} (${t("wiki.gitSync.newOne")})` : branch}
            wholeValue
          />
          <GroupedRow label={t("wiki.gitSync.directory")} value={repositoryFolder(t, directory ?? "")} wholeValue />
        </GroupedList>
        {plan.isPending ? (
          <SkeletonList rows={3} />
        ) : plan.isError ? (
          <LoadFailed error={plan.error} onRetry={() => void plan.refetch()} />
        ) : (
          <>
            {plan.data.limited ? (
              <>
                <Gap />
                <Notice icon="lock">
                  {t("wiki.gitSync.limitedNotice", { folder: pathSaid(folder ?? ""), repository: repoPath })}
                </Notice>
              </>
            ) : null}
            <Gap />
            <Parts {...plan.data} />
            {plan.data.leaves ? (
              <GroupedFooter>
                {t("wiki.gitSync.planLeaves", {
                  count: plan.data.leaves.count,
                  repository: plan.data.leaves.repoPath,
                })}
              </GroupedFooter>
            ) : null}
          </>
        )}
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={go}
          loading={action.isPending}
          disabled={!action.isPending && !plan.isSuccess}
          onPress={connect}
        />
      </SheetFoot>
    </>
  );
}

/** What goes each way, how much of it, and on a press which. */
function Parts({ sent, received, differ, kept }: WikiGitPreview) {
  const { t } = useTranslation();
  const way = useSheetWay();
  const part = (icon: IconName, title: string, of: WikiGitSome, value: string, note?: string, titles = false) =>
    of.count > 0 ? (
      <GroupedRow
        key={title}
        icon={icon}
        label={title}
        labelLines={0}
        value={value}
        chevron
        onPress={() => way.push?.(<Names title={title} of={of} note={note} titles={titles} />)}
      />
    ) : null;
  const pages = ({ count }: WikiGitSome) => t("wiki.pageCount", { count });
  const parts = [
    part("up", t("wiki.gitSync.planSent"), sent, pages(sent)),
    part("down", t("wiki.gitSync.planReceived"), received, t("wiki.gitSync.files", { count: received.count })),
    part("swap", t("wiki.gitSync.planDiffer"), differ, pages(differ), t("wiki.gitSync.planDifferHint"), true),
    part("lock", t("wiki.gitSync.planKept"), kept, pages(kept), t("wiki.gitSync.planKeptHint"), true),
  ].filter(Boolean);
  return (
    <GroupedList>
      {parts.length ? parts : <GroupedRow icon="check" label={t("wiki.gitSync.planNone")} labelLines={0} />}
    </GroupedList>
  );
}

/** Which ones: the files by their path, or by its title a page that has none there. */
function Names({
  title,
  of: { count, some },
  note,
  titles,
}: {
  title: string;
  of: WikiGitSome;
  note: string | undefined;
  titles: boolean;
}) {
  const { t } = useTranslation();
  const more = count - some.length;
  return (
    <>
      <SheetTitle title={title} />
      {note ? (
        <Text variant="body" tone="muted">
          {note}
        </Text>
      ) : null}
      <GroupedList>
        {some.map((item) => (
          <GroupedRow key={`${item.path}/${item.title}`} label={titles ? item.title : item.path} labelLines={0} />
        ))}
        {more > 0 ? <GroupedRow label={t("wiki.gitSync.andMore", { count: more })} faint /> : null}
      </GroupedList>
    </>
  );
}
