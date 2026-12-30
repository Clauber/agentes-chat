import {
  type Actor,
  type Issue,
  type IssuePriority,
  type IssueStatus,
  keys,
  useApi,
  useIssueAction,
  useIssueColumns,
} from "@agenteschat/client";
import { isGithubLink } from "@agenteschat/client/lib/github-link";
import { canDeleteIssue, deleteIssueText, isOpen, PRIORITIES, STATUSES } from "@agenteschat/client/lib/issues";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { Button, confirmAction, type HeaderMenuItem, Locked, SheetFoot, SheetTitle, Text, TOUCH, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { useShareWork } from "../chat/WorkLine";
import { askToStopRun } from "../routines/hooks";
import { type ActionChoice, chooseAction } from "../settings/parts";
import { useDirectory, useErrorToast, useMeId, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { errorHaptic, goBack, successHaptic, tapHaptic } from "../shared/parts";
import { inGroup } from "../shared/pick-options";
import { useSheet } from "../shared/SheetHost";
import { TextArea } from "../shared/TextArea";
import { WhoSeesTray } from "../shared/WhoSees";
import { columnChoices, columnOfIssue, firstAgentAdded } from "./logic";
import { useColumnLabel } from "./parts";
import { pickDue } from "./pick-due";
import { useStartAgent } from "./useStartAgent";
import { useTaskPicks } from "./useTaskPicks";

/** The most columns a menu at the finger holds: more of them open a list, by stage. */
const MENU_MOST = 8;

/** The description in the wiki's editor. */
export const writeDescription = (i: Pick<Issue, "number">) =>
  router.push({ pathname: "/issue-description", params: { number: i.number } });

/** Concluir / Reabrir: done with a success tap and a toast, or why it failed. */
export function useFinish(i: Issue) {
  const { t } = useTranslation();
  const action = useIssueAction(useOrgId());
  const toast = useToast();
  const failed = useErrorToast();
  const open = isOpen(i);
  const status: IssueStatus = open ? "done" : "todo";
  const run = () =>
    action.mutate(
      { type: "update", id: i.id, patch: { status } },
      {
        onSuccess: () => {
          successHaptic();
          toast({ title: t(open ? "mobile.issues.finished" : "mobile.issues.reopened", { number: i.number }) });
        },
        onError: (err) => {
          errorHaptic();
          failed(err);
        },
      },
    );
  return { label: t(open ? "mobile.issues.finish" : "mobile.issues.reopen"), pending: action.isPending, run };
}

/** Who sees a task: saved by the tray's button, one change in its history whatever one touched on the way. */
function TaskSees({ issue: i }: { issue: Issue }) {
  const { t } = useTranslation();
  const action = useIssueAction(useOrgId());
  const audience = i.audience ?? { mode: "everyone" as const, userIds: [], channelId: null };
  return (
    <WhoSeesTray
      title={t("whoSees.taskTitle")}
      value={audience}
      {...(audience.channelId ? { note: t("whoSees.tied") } : {})}
      saving={action.isPending}
      save={(choice) => action.mutateAsync({ type: "audience", id: i.id, audience: choice })}
    />
  );
}

/**
 * What changes a task's fields, each picked where it is pressed: its state (the board's columns, or the stages while
 * they load), its priority and its due date from a menu at the finger; who does it (several, each touch saved at once;
 * the first agent it gets is asked and starts), its project and who sees it on a sheet. What one picks shows at once; a
 * change refused puts it back and says why.
 */
export function useIssuePickers(i: Issue) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const orgId = useOrgId();
  const action = useIssueAction(orgId);
  const start = useStartAgent();
  const columns = useIssueColumns(orgId);
  const columnLabel = useColumnLabel();
  const failed = useErrorToast();
  const { pickWho, pickProject } = useTaskPicks();
  const update = (patch: Extract<Parameters<typeof action.mutate>[0], { type: "update" }>["patch"]) =>
    action.mutate({ type: "update", id: i.id, patch }, { onError: failed });
  // One tap on the who picker, saved at once (ADR 0188). The first agent the task gets is asked and starts on it, the
  // others it has staying, as a single pick always did; with an agent on it already, another one only gets the task.
  // A save that fails says so and rejects, which takes the tap back on the picker; an agent that couldn't start stays
  // the task's (`useStartAgent` says why), so that tap stays.
  const assign = (next: Actor[], was: Actor[]) => {
    const starter = firstAgentAdded(was, next);
    if (starter) return start.run({ ...i, assignees: was }, starter.id, { done: t("mobile.issues.changed") });
    return action.mutateAsync({ type: "update", id: i.id, patch: { assignees: next } }).catch((error: unknown) => {
      failed(error);
      throw error;
    });
  };
  const choose = (title: string, options: ActionChoice[]) => chooseAction(title, options, t("common.cancel"));
  const stages = columnChoices(columns.data ?? []);
  const board = stages.flatMap((stage) => stage.columns);
  const column = columnOfIssue(i, board);
  return {
    column,
    columnLabel,
    pickColumn: async () => {
      if (board.length > MENU_MOST) {
        const to = await pickOne({
          title: t("issues.column"),
          value: column?.id,
          options: stages.flatMap((s) =>
            inGroup(
              t(`mobile.issues.section.${s.stage}`),
              s.columns.map((to) => ({ key: to.id, label: columnLabel(to), labelLines: 0 })),
            ),
          ),
        });
        if (to && to !== column?.id) update({ columnId: to });
        return;
      }
      choose(
        t("issues.column"),
        board.length > 0
          ? board.map((to) => ({
              label: columnLabel(to),
              checked: to.id === column?.id,
              // Given up on, apart from how far it is.
              starts: to.stage === "canceled",
              onPress: () => update({ columnId: to.id }),
            }))
          : STATUSES.map((status) => ({
              label: t(`issues.status.${status}`),
              checked: status === i.status,
              starts: status === "canceled",
              onPress: () => update({ status }),
            })),
      );
    },
    pickAssignee: () => pickWho(i.assignees, assign),
    pickProject: () => pickProject(i.project ?? null, (projectId) => update({ projectId })),
    pickPriority: () =>
      choose(
        t("issues.form.priority"),
        PRIORITIES.map((priority: IssuePriority) => ({
          label: t(`issues.priority.${priority}`),
          checked: priority === i.priority,
          onPress: () => update({ priority }),
        })),
      ),
    pickDue: async () => {
      const dueDate = await pickDue(t, i.dueDate);
      if (dueDate !== undefined && dueDate !== i.dueDate) update({ dueDate });
    },
    pickWhoSees: () => sheet.open(<TaskSees issue={i} />),
  };
}

/** Takes a file off the task, asked first (an `artifact_unlinked` in its activity), never out of the Drive. */
export function useRemoveFile(i: Issue) {
  const { t } = useTranslation();
  const action = useIssueAction(useOrgId());
  const toast = useToast();
  const failed = useErrorToast();
  return (file: { id: string; title: string }) => () => {
    tapHaptic();
    confirmAction({
      title: t("issues.files.remove", { name: file.title }),
      text: t("mobile.issues.removeFileText"),
      action: t("issues.files.removeShort"),
      onConfirm: () =>
        action.mutate(
          { type: "update", id: i.id, patch: { removeFiles: [file.id] } },
          {
            onSuccess: () => toast({ title: t("issues.files.removed", { name: file.title }) }),
            onError: (error) => {
              errorHaptic();
              failed(error);
            },
          },
        ),
    });
  };
}

/** One line of the task written on a sheet: its title, its GitHub link (pasted, changed or taken off). */
function LineSheet({ issue: i, what }: { issue: Issue; what: "title" | "github" }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const action = useIssueAction(useOrgId());
  const failed = useErrorToast();
  const link = what === "github";
  const now = link ? (i.githubUrl ?? "") : i.title;
  const [text, setText] = useState(now);
  const [invalid, setInvalid] = useState(false);
  const said = t(link ? "issues.github.label" : "issues.edit.title");
  const save = (patch: Parameters<typeof action.mutate>[0] & { type: "update" }) =>
    action.mutate(patch, { onSuccess: () => sheet.close(), onError: failed });
  const submit = () => {
    const words = text.replace(/\s+/g, " ").trim();
    if (words === now) return sheet.close();
    if (link) {
      if (words && !isGithubLink(words)) return setInvalid(true);
      return save({ type: "update", id: i.id, patch: { githubUrl: words || null } });
    }
    if (words) save({ type: "update", id: i.id, patch: { title: words } });
  };
  return (
    <>
      <SheetTitle title={said} />
      <Locked when={action.isPending}>
        <TextArea
          autoFocus
          multiline={!link}
          minHeight={TOUCH}
          value={text}
          onChangeText={(v) => {
            setText(v);
            setInvalid(false);
          }}
          submitBehavior="submit"
          returnKeyType="done"
          onSubmitEditing={submit}
          accessibilityLabel={said}
          {...(link
            ? {
                placeholder: t("issues.github.placeholder"),
                autoCapitalize: "none" as const,
                autoCorrect: false,
                keyboardType: "url" as const,
              }
            : {})}
        />
      </Locked>
      {invalid ? (
        <Text variant="small" tone="danger">
          {t("issues.github.invalid")}
        </Text>
      ) : null}
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("common.save")}
          loading={action.isPending}
          disabled={!link && !text.trim()}
          onPress={submit}
        />
        {link && i.githubUrl ? (
          <Button
            variant="secondary"
            wide
            label={t("issues.github.remove")}
            disabled={action.isPending}
            onPress={() => save({ type: "update", id: i.id, patch: { githubUrl: null } })}
          />
        ) : null}
      </SheetFoot>
    </>
  );
}

/**
 * The page's "…": what can be done with the task and isn't on the page to press: talk about it, write its title and its
 * description; its project, its GitHub link, who sees it and showing the agent's work to everyone; stopping the agent,
 * canceling and deleting it, as the web allows.
 */
export function useIssueMenu(
  i: Issue,
  { pickers, onTalk }: { pickers: ReturnType<typeof useIssuePickers>; onTalk: () => void },
): HeaderMenuItem[] {
  const { t } = useTranslation();
  const sheet = useSheet();
  const orgId = useOrgId();
  const api = useApi();
  const qc = useQueryClient();
  const dir = useDirectory();
  const meId = useMeId();
  const { org } = useOrg();
  const action = useIssueAction(orgId);
  const toast = useToast();
  const shareWork = useShareWork(i);
  const stop = useMutation({
    mutationFn: (runId: string) => api.agents.cancelRun(orgId, runId),
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.issues(orgId) }),
  });
  const failed = useErrorToast();
  const w = i.work;
  const items: HeaderMenuItem[] = [
    {
      label: t("mobile.issues.talk"),
      icon: "chat",
      sf: "bubble.left.and.bubble.right",
      section: "write",
      onPress: onTalk,
    },
    {
      label: t("issues.edit.title"),
      icon: "pen",
      sf: "pencil",
      section: "write",
      onPress: () => sheet.open(<LineSheet issue={i} what="title" />),
    },
    {
      label: t("issues.edit.description"),
      icon: "text",
      sf: "text.alignleft",
      section: "write",
      onPress: () => writeDescription(i),
    },
    {
      label: t("issues.projects.label"),
      icon: "drive",
      sf: "folder",
      section: "where",
      sub: i.project?.name,
      onPress: pickers.pickProject,
    },
    {
      label: t("issues.github.label"),
      icon: "link",
      sf: "link",
      section: "where",
      onPress: () => sheet.open(<LineSheet issue={i} what="github" />),
    },
    {
      label: t("whoSees.label"),
      icon: i.audience?.mode === "people" ? "lock" : "globe",
      sf: "eye",
      section: "where",
      onPress: pickers.pickWhoSees,
    },
  ];
  if (shareWork)
    items.push({
      label: t("work.shareEveryone"),
      icon: "globe",
      sf: "globe",
      section: "where",
      onPress: () => {
        if (!shareWork.pending) shareWork.share();
      },
    });
  if (w?.state === "running" && w.runId) {
    const runId = w.runId;
    const end = () => stop.mutate(runId, { onError: failed });
    items.push({
      label: t("issues.work.stop"),
      icon: "pause",
      sf: "stop.circle",
      section: "end",
      onPress: () =>
        w.background
          ? askToStopRun(t, { title: null, agent: dir.nameOf({ type: "agent", id: w.agentId }) }, end)
          : end(),
    });
  }
  if (isOpen(i))
    items.push({
      label: t("mobile.issues.actions.cancel"),
      icon: "x",
      sf: "xmark.circle",
      section: "end",
      destructive: true,
      // Asked first: a stray tap would close the task for everyone.
      onPress: () =>
        confirmAction({
          title: t("mobile.issues.actions.cancelTitle", { number: i.number }),
          text: t("mobile.issues.actions.cancelText"),
          action: t("mobile.issues.actions.cancel"),
          cancels: true,
          onConfirm: () =>
            action.mutate(
              { type: "update", id: i.id, patch: { status: "canceled" } },
              {
                onSuccess: () => toast({ title: t("mobile.issues.actions.canceled", { number: i.number }) }),
                onError: failed,
              },
            ),
        }),
    });
  if (canDeleteIssue(org, i, meId))
    items.push({
      label: t("issues.delete.action"),
      icon: "trash",
      sf: "trash",
      section: "end",
      destructive: true,
      onPress: () => {
        const working = i.work && i.work.state !== "stalled" ? dir.nameOf({ type: "agent", id: i.work.agentId }) : null;
        confirmAction({
          title: t("issues.delete.title", { number: i.number }),
          text: deleteIssueText(t, i, working),
          action: t("issues.delete.confirm"),
          onConfirm: () =>
            action.mutate(
              { type: "delete", id: i.id },
              {
                onSuccess: () => {
                  toast({ title: t("issues.delete.done", { number: i.number }) });
                  // Opened from a link with nothing under it: Tarefas, never a dead end.
                  goBack("/issues");
                },
                onError: failed,
              },
            ),
        });
      },
    });
  return items;
}
