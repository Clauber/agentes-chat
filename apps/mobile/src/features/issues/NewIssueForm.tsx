import {
  type Actor,
  type Issue,
  type IssuePriority,
  useAiStatus,
  useIssueAction,
  useIssueColumns,
  useIssueProjects,
} from "@agenteschat/client";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { dueLabel, upperFirst } from "@agenteschat/client/lib/format";
import { pickableProjects } from "@agenteschat/client/lib/issue-projects";
import { assigneeNames, PRIORITIES } from "@agenteschat/client/lib/issues";
import { aiStateOf } from "@agenteschat/client/lib/no-ai";
import { type AudienceChoice, EVERYONE } from "@agenteschat/client/lib/who-sees";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GROUPED_ROW, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, useToast } from "@/ui";
import { NAME_MOST } from "../new/write";
import { wholeOf } from "../new/written";
import { chooseAction, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { Face } from "../shared/Face";
import { useDirectory, useErrorToast, useMeId, useOrgId } from "../shared/hooks";
import { goBack, successHaptic } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { overLimit, TextArea } from "../shared/TextArea";
import { TitleArea } from "../shared/TitleArea";
import { useWhoSeesLabel, WhoWillSeeTray } from "../shared/WhoSees";
import { columnOfIssue } from "./logic";
import { ProjectDot, useColumnLabel } from "./parts";
import { pickDue } from "./pick-due";
import { useStartAgent } from "./useStartAgent";
import { useTaskPicks } from "./useTaskPicks";

const TITLE_LIMIT = { max: NAME_MOST.task };
const DESCRIPTION_LIMIT = { max: FIELD_LIMITS.issueDescription };
const close = () => goBack("/issues");

/**
 * "Nova tarefa", a screen pushed over Tarefas (the native bar: back, the title, "Criar"), on the settings' form page
 * (`SettingsPage`: a focused field scrolls clear of the keyboard on both systems, the bar over the keyboard walks
 * the fields): the title (the person taps it: the keyboard never comes up on its own), a description, who does it
 * (several at once, ADR 0188; the first agent picked is asked right away, as on the web: it starts and the status moves
 * on its own), its project, the priority, the due date and who sees it, each picked where it is pressed. From a board
 * column's "+" (`column`), it goes in that column; from a project's tasks (`project`), it starts in that project; from
 * an agent (`agent`), with them on the task; from the line it was begun in (`written`), it goes on with what was there.
 */
export function NewIssueForm() {
  return (
    <SheetHostProvider>
      <TaskForm />
    </SheetHostProvider>
  );
}

function TaskForm() {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const locale = i18n.language;
  const toast = useToast();
  const failed = useErrorToast();
  const dir = useDirectory();
  const meId = useMeId();
  const orgId = useOrgId();
  const action = useIssueAction(orgId);
  const start = useStartAgent();
  const ai = useAiStatus(orgId);
  const columns = useIssueColumns(orgId);
  const columnLabel = useColumnLabel();
  const from = useLocalSearchParams<{ column?: string; project?: string; agent?: string; written?: string }>();
  const [begun] = useState(() => wholeOf("task", from.written));
  const projects = pickableProjects(useIssueProjects(orgId).data?.projects ?? []);
  const [projectId, setProjectId] = useState<string | null>(begun?.projectId ?? from.project ?? null);
  const project = projects.find((p) => p.id === projectId) ?? null;
  const column = from.column ? columns.data?.find((c) => c.id === from.column) : undefined;
  const [title, setTitle] = useState(begun?.title ?? "");
  const [text, setText] = useState(begun?.description ?? "");
  // Until somebody is picked, the agent it was begun from, once the workspace's agents are known.
  const [picked, setPicked] = useState<Actor[] | null>(begun?.who ?? null);
  const who: Actor[] =
    picked ?? (from.agent && dir.agentById.has(from.agent) ? [{ type: "agent", id: from.agent }] : []);
  const [priority, setPriority] = useState<IssuePriority>(begun?.priority ?? "normal");
  const [due, setDue] = useState<string | null>(begun?.due ?? null);
  const [audience, setAudience] = useState<AudienceChoice>(EVERYONE);
  const seesLabel = useWhoSeesLabel();
  const { pickWho, pickProject } = useTaskPicks();
  const ready =
    title.trim().length > 0 &&
    !overLimit(title, TITLE_LIMIT) &&
    !overLimit(text, DESCRIPTION_LIMIT) &&
    !action.isPending;
  // A back swipe with a task half written asks first, as the web's dialog keeps it from a stray click.
  const leave = useUnsavedGuard(title.trim() !== "" || text.trim() !== "");
  const whoName = (a: Actor | null) =>
    !a ? t("mobile.issues.nobody") : a.type === "person" && a.id === meId ? t("mobile.issues.you") : dir.nameOf(a);
  const [only] = who;
  const whoRole = who.length === 1 && only?.type === "agent" ? (dir.agentById.get(only.id)?.role ?? "") : "";
  // The first agent picked starts on the task once it exists; the others it is given to only have it.
  const starter = who.find((a) => a.type === "agent");

  const submit = () => {
    if (!ready) return;
    action.mutate(
      {
        type: "create",
        input: {
          title: title.trim(),
          description: text.trim(),
          assignees: who.filter((a) => a !== starter),
          priority,
          dueDate: due,
          ...(project ? { projectId: project.id } : {}),
          audience,
        },
      },
      {
        onSuccess: (created) => {
          const issue = created as Issue;
          // New tasks land in A fazer's first column; another one was picked by its "+" (an agent's moves on).
          if (column && !starter && columnOfIssue(issue, columns.data ?? [])?.id !== column.id)
            void action.mutateAsync({ type: "update", id: issue.id, patch: { columnId: column.id } }).catch(failed);
          // An agent picked here starts right away: assigned, its run linked, in progress (as on the web).
          if (starter) start.run(issue, starter.id, { created: true });
          successHaptic();
          toast({
            title: t("mobile.issues.form.created", { number: issue.number }),
            ...(starter ? { agentId: starter.id } : {}),
          });
          leave();
          close();
        },
        onError: failed,
      },
    );
  };

  const pickPriority = () =>
    chooseAction(
      t("issues.form.priority"),
      PRIORITIES.map((p) => ({
        label: t(`issues.priority.${p}`),
        checked: p === priority,
        onPress: () => setPriority(p),
      })),
      t("common.cancel"),
    );
  const askDue = async () => {
    const day = await pickDue(t, due);
    if (day !== undefined) setDue(day);
  };
  return (
    <SettingsPage
      title={t("mobile.issues.form.title")}
      action={{ label: t("mobile.issues.form.create"), disabled: !ready, onPress: submit }}
      locked={action.isPending}
      toolbar
    >
      <View style={styles.fields}>
        <TitleArea
          title={title}
          onTitle={setTitle}
          placeholder={t("mobile.issues.form.titlePlaceholder")}
          accessibilityLabel={t("issues.form.title")}
          limit={TITLE_LIMIT}
        />
        <TextArea
          value={text}
          onChangeText={setText}
          placeholder={t("mobile.issues.form.description")}
          accessibilityLabel={t("mobile.issues.form.description")}
          minHeight={96}
          limit={DESCRIPTION_LIMIT}
        />
        <View>
          <GroupedHeader>{t("mobile.issues.form.who")}</GroupedHeader>
          <GroupedList>
            <GroupedRow
              label={
                only
                  ? assigneeNames(
                      t,
                      who.map((a) => whoName(a)),
                    )
                  : whoName(null)
              }
              leading={only ? <Face who={only} size={GROUPED_ROW.lead} live={false} /> : undefined}
              icon={only ? undefined : "agent"}
              value={whoRole || undefined}
              menu
              onPress={() => void pickWho(who, setPicked)}
            />
          </GroupedList>
          {starter ? (
            <GroupedFooter>
              {/* "Starts as soon as it's created" isn't true for an agent with no AI: it waits for one. */}
              {aiStateOf(ai.data, starter.id) === "no_ai"
                ? t("mobile.ai.taskNoAi", { name: dir.agentById.get(starter.id)?.name ?? "" })
                : t("mobile.issues.form.agentStarts")}
            </GroupedFooter>
          ) : null}
        </View>
        {/* Its facts under a list of their own, with no heading: each row names itself. */}
        <View style={styles.details}>
          <GroupedList>
            {column ? (
              <GroupedRow icon="circle" label={t("issues.column")} sub={columnLabel(column)} subLines={0} />
            ) : null}
            {projects.length > 0 ? (
              <GroupedRow
                logo={<ProjectDot color={project?.color} />}
                label={t("issues.projects.label")}
                value={project?.name ?? t("issues.projects.none")}
                menu
                onPress={() => void pickProject(project, setProjectId)}
              />
            ) : null}
            <GroupedRow
              icon="flag"
              label={t("issues.form.priority")}
              value={t(`issues.priority.${priority}`)}
              menu
              onPress={pickPriority}
            />
            <GroupedRow
              icon="clock"
              label={t("mobile.issues.form.due")}
              value={due ? upperFirst(dueLabel(t, locale, due), locale) : t("mobile.issues.form.dueChoice.none")}
              menu
              onPress={() => void askDue()}
            />
            <GroupedRow
              icon={audience.mode === "everyone" ? "globe" : "lock"}
              label={t("whoSees.label")}
              value={seesLabel(audience)}
              wholeValue
              menu
              onPress={() =>
                sheet.open(<WhoWillSeeTray title={t("whoSees.taskTitle")} value={audience} apply={setAudience} />)
              }
            />
          </GroupedList>
        </View>
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  // Under the page's own 4 pt top: the fields 8 under the bar, 12 apart.
  fields: { paddingTop: 4, gap: 12 },
  // A header's room above the list, so it stands apart from the one over it.
  details: { paddingTop: 12 },
});
