import type { WikiGitConflictDetail } from "@agenteschat/client";
import { errorCode } from "@agenteschat/client/lib/errors";
import {
  gitHostName,
  useWikiGitAction,
  useWikiGitConflict,
  useWikiGitMerge,
} from "@agenteschat/client/lib/wiki-git-sync";
import { useTranslation } from "react-i18next";
import { Keyboard } from "react-native";
import { useToast } from "@/ui";
import { useFailed } from "../../routines/hooks";
import { useUnsavedGuard } from "../../settings/parts";
import { LoadFailed } from "../../shared/FirstUse";
import { useOrgId } from "../../shared/hooks";
import { PaperScreen } from "../../shared/PaperScreen";
import { goBack, successHaptic, useLatest } from "../../shared/parts";
import { SheetHostProvider, useSheet } from "../../shared/SheetHost";
import { PageBones } from "../../shared/TextBones";
import { MarkdownPage } from "../MarkdownPage";
import { CompareTray } from "./CompareTray";
import { useWikiGitHere } from "./useWikiGitHere";

/** How much a page's text holds (the server's own limit). */
const BODY = { max: 200_000 };

/** The two versions of a page in one text, for someone to leave only what holds. */
export function WikiGitJoinScreen({ id }: { id: string }) {
  return (
    <SheetHostProvider>
      <Joined id={id} />
    </SheetHostProvider>
  );
}

function Joined({ id }: { id: string }) {
  const { t } = useTranslation();
  const conflict = useWikiGitConflict(useOrgId(), id);
  if (conflict.data) return <Joining conflict={conflict.data} />;
  return (
    <PaperScreen title={t("wiki.gitSync.joinBoth")}>
      {conflict.error ? (
        <LoadFailed error={conflict.error} onRetry={() => void conflict.refetch()} size="page" />
      ) : (
        <PageBones />
      )}
    </PaperScreen>
  );
}

function Joining({ conflict }: { conflict: WikiGitConflictDetail }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const action = useWikiGitAction(useOrgId());
  const { syncs } = useWikiGitHere();
  const merge = useWikiGitMerge(conflict, true);
  // For the versions as they are by the time it is pressed: the tray opens before they are read again.
  const join = useLatest(merge.begin);
  const leave = useUnsavedGuard(merge.dirty && !action.isSuccess);
  const { id, title, revision } = conflict;
  const host = syncs.data?.find((sync) => sync.conflicts.some((one) => one.id === id))?.host ?? "git";
  const out = () => {
    leave();
    goBack();
  };
  /** Either side changed meanwhile: they are seen again before what was written goes, and it is kept. */
  const compare = () =>
    sheet.open(<CompareTray id={id} title={title} host={gitHostName(host)} onJoin={join} onDone={out} />);
  const save = () => {
    Keyboard.dismiss();
    action.mutate(
      { type: "resolve", id, resolution: { choice: "merge", revision, body: merge.body } },
      {
        onSuccess: () => {
          successHaptic();
          toast({ title: t("wiki.gitSync.joined") });
          out();
        },
        onError: (error) => {
          failed(error);
          if (errorCode(error) === "wiki.git_conflict_changed") compare();
        },
      },
    );
  };
  return (
    <MarkdownPage
      title={title}
      line={t("wiki.gitSync.joinHint")}
      label={t("wiki.gitSync.finalVersion")}
      placeholder={t("mobile.wiki.placeholder")}
      value={merge.body}
      onChange={merge.setBody}
      limit={BODY}
      saving={action.isPending}
      onSave={merge.merging ? save : compare}
    />
  );
}
