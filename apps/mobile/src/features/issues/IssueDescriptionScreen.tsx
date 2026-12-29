import { type Issue, useIssue, useIssueAction } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard } from "react-native";
import { EmptyState, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack, successHaptic } from "../shared/parts";
import { PageBones } from "../shared/TextBones";
import { MarkdownPage } from "../wiki/MarkdownPage";

const LIMIT = { max: FIELD_LIMITS.issueDescription };

/** A task's description, written as the wiki's pages are. */
export function IssueDescriptionScreen({ number }: { number: number }) {
  const { t } = useTranslation();
  const issue = useIssue(useOrgId(), number);
  if (issue.data) return <Writer issue={issue.data} />;
  return (
    <PaperScreen title={t("issues.description")}>
      {isGone(issue.error) ? (
        <EmptyState size="page" icon="issue" title={t("issues.notFound")} />
      ) : issue.isError ? (
        <LoadFailed error={issue.error} onRetry={() => void issue.refetch()} size="page" />
      ) : (
        <PageBones />
      )}
    </PaperScreen>
  );
}

function Writer({ issue: { id, title, description } }: { issue: Issue }) {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const action = useIssueAction(useOrgId());
  const [now, setNow] = useState({ body: description, from: description });
  const typed = now.body !== now.from;
  // Nothing written yet: one starts from what the task says by now.
  if (!typed && action.isIdle && now.from !== description) setNow({ body: description, from: description });
  const dirty = now.body.trim() !== now.from.trim();
  const leave = useUnsavedGuard(dirty);
  const save = () => {
    Keyboard.dismiss();
    action.mutate(
      { type: "update", id, patch: { description: now.body.trim() } },
      {
        onSuccess: () => {
          leave();
          successHaptic();
          toast({ title: t("common.saved") });
          goBack();
        },
        onError: failed,
      },
    );
  };
  return (
    <MarkdownPage
      title={t("issues.description")}
      line={title}
      label={t("issues.description")}
      placeholder={t("issues.form.descriptionPlaceholder")}
      value={now.body}
      onChange={(body) => setNow((was) => ({ ...was, body }))}
      limit={LIMIT}
      saving={action.isPending}
      onSave={dirty ? save : null}
    />
  );
}
