import {
  type Actor,
  type Issue,
  type IssuePriority,
  useAiStatus,
  useIssueAction,
  useIssueProjects,
} from "@agenteschat/client";
import { dueLabel, upperFirst } from "@agenteschat/client/lib/format";
import { pickableProjects } from "@agenteschat/client/lib/issue-projects";
import { assigneeNames, PRIORITIES } from "@agenteschat/client/lib/issues";
import { aiStateOf } from "@agenteschat/client/lib/no-ai";
import { EVERYONE } from "@agenteschat/client/lib/who-sees";
import { useTranslation } from "react-i18next";
import { router } from "@/ui/navigation";
import { ProjectDot } from "../issues/parts";
import { pickDue } from "../issues/pick-due";
import { useStartAgent } from "../issues/useStartAgent";
import { useTaskPicks } from "../issues/useTaskPicks";
import { Face } from "../shared/Face";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { CHIP_FACE, type Made, type WriteChip, WriteFoot, type WriteParts } from "./WriteFoot";
import { taskOf } from "./write";
import { handWhole } from "./written";

/** A task, under its words: who does it, by when, how much it matters and its project. */
export function TaskWrite({ words, reading, picks, base, pick, ask, holds, onWhole, makes, onMake }: WriteParts) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const orgId = useOrgId();
  const dir = useDirectory();
  const meId = useMeId();
  const action = useIssueAction(orgId);
  const start = useStartAgent();
  const ai = useAiStatus(orgId).data;
  const projects = pickableProjects(useIssueProjects(orgId).data?.projects ?? []);
  const { pickWho, pickProject } = useTaskPicks();
  const task = taskOf(words, reading, picks, base);
  const { title, description, who, due, priority } = task;
  const project = projects.find((p) => p.id === task.projectId) ?? null;
  const projectId = project?.id ?? null;

  const nameOf = (one: Actor) => (one.type === "person" && one.id === meId ? t("mobile.issues.you") : dir.nameOf(one));
  const names = who.length > 0 ? assigneeNames(t, who.map(nameOf)) : null;
  const day = due ? dueLabel(t, locale, due) : null;
  const [first] = who;
  const pickPriority = async () => {
    const picked = await ask({
      title: t("issues.form.priority"),
      value: priority,
      options: PRIORITIES.map((key) => ({ key, label: t(`issues.priority.${key}`) })),
    });
    if (picked) pick({ priority: picked as IssuePriority });
  };
  const chips: WriteChip[] = [
    {
      key: "who",
      label: names ?? t("mobile.issues.form.who"),
      name: t("mobile.issues.form.who"),
      quiet: !names,
      leading: first ? <Face who={first} size={CHIP_FACE} live={false} /> : "agent",
      told: picks.who || !names ? null : names,
      onPress: () => void holds(() => pickWho(who, (who) => pick({ who }))),
    },
    {
      key: "day",
      label: day ? upperFirst(day, locale) : t("issues.due"),
      name: t("issues.due"),
      quiet: !day,
      leading: "calendar",
      told: picks.day === undefined ? reading.day : null,
      onPress: () =>
        void pickDue(t, due, ask).then((day) => {
          if (day !== undefined) pick({ day });
        }),
    },
    {
      key: "priority",
      label: priority === "normal" ? t("issues.form.priority") : t(`issues.priority.${priority}`),
      name: t("issues.form.priority"),
      quiet: priority === "normal",
      leading: "flag",
      onPress: () => void pickPriority(),
    },
    ...(projects.length > 0
      ? [
          {
            key: "project",
            label: project?.name ?? t("issues.projects.label"),
            name: t("issues.projects.label"),
            quiet: !project,
            leading: <ProjectDot color={project?.color} />,
            onPress: () => void pickProject(project, (projectId) => pick({ projectId }), ask),
          },
        ]
      : []),
    {
      key: "more",
      label: t("common.more"),
      name: t("mobile.issues.new"),
      quiet: true,
      leading: "more",
      onPress: () => onWhole(() => `/issues/new?written=${handWhole("task", { ...task, projectId })}`),
    },
  ];

  // The first agent it is given to starts on it once it exists; the others only have it (`NewIssueForm`).
  const starter = who.find((one) => one.type === "agent");
  const make = (): Made => ({
    words: t("mobile.new.made.task"),
    sub:
      starter && aiStateOf(ai, starter.id) === "no_ai"
        ? t("mobile.ai.taskNoAi", { name: nameOf(starter) })
        : names && day
          ? `${names} · ${day}`
          : (names ?? (day && upperFirst(day, locale))),
    went: action
      .mutateAsync({
        type: "create",
        input: {
          title,
          description,
          assignees: who.filter((one) => one !== starter),
          priority,
          dueDate: due,
          ...(projectId ? { projectId } : {}),
          audience: EVERYONE,
        },
      })
      .then((made) => {
        const issue = made as Issue;
        if (starter) start.run(issue, starter.id, { created: true });
        return () => router.push(`/issues/${issue.number}`);
      }),
  });
  return <WriteFoot chips={chips} make={title ? make : null} makes={makes} onMake={onMake} />;
}
