import { type Actor, type IssueProjectRef, useIssueProjects } from "@agenteschat/client";
import { NO_PROJECT, pickableProjects, projectFilterRows } from "@agenteschat/client/lib/issue-projects";
import { useTranslation } from "react-i18next";
import { useFailed } from "../routines/hooks";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { type PickOption, pickOne, pickSeveral } from "../shared/PickerSheet";
import { actorKey, actorOf, actorOption, inGroup } from "../shared/pick-options";
import { ProjectDot } from "./parts";

/**
 * What a task's fields are picked from, asked where they are pressed: who does it (several, ADR 0188), its project, and
 * the project whose tasks Tarefas shows.
 */
export function useTaskPicks() {
  const { t } = useTranslation();
  const dir = useDirectory();
  const meId = useMeId();
  const projects = useIssueProjects(useOrgId());
  const failed = useFailed();

  /**
   * The agents the person can talk to, then the person and everybody else of the workspace, then whoever has the task
   * and isn't among them (an agent they can't talk to, someone who left), to take off or put back. A touch counts at
   * once.
   */
  const pickWho = (value: readonly Actor[], apply: (who: Actor[], was: Actor[]) => unknown) => {
    const agents = dir.agents.filter((a) => a.canTalk !== false);
    const people = [...dir.memberById.values()].filter((m) => m.userId !== meId);
    const others = value.filter((a) =>
      a.type === "agent" ? !agents.some((offered) => offered.id === a.id) : a.id !== meId && !dir.memberById.has(a.id),
    );
    return pickSeveral({
      title: t("mobile.issues.form.who"),
      options: [
        ...inGroup(
          "",
          agents.map((a) => actorOption({ type: "agent", id: a.id }, a.name, a.role)),
        ),
        ...inGroup("", [
          ...(meId ? [actorOption({ type: "person", id: meId }, t("mobile.issues.you"))] : []),
          ...people.map((m) => actorOption({ type: "person", id: m.userId }, m.name, m.handle ? `@${m.handle}` : null)),
          ...others.map((a) => actorOption(a, dir.nameOf(a), a.type === "agent" ? dir.anyAgent(a.id)?.role : null)),
        ]),
      ],
      values: value.map(actorKey),
      apply: (keys, was) => apply(keys.map(actorOf), was.map(actorOf)),
    });
  };

  /** The projects, asked for again when they aren't here as one presses; null once it was said that they didn't come. */
  const known = async () => {
    if (projects.data) return projects.data.projects;
    const { data, error } = await projects.refetch();
    if (!data) failed(error);
    return data?.projects ?? null;
  };
  const dot = (color?: string): PickOption["leading"] => ({ kind: "logo", logo: <ProjectDot color={color} /> });
  const none: PickOption = { key: NO_PROJECT, label: t("issues.projects.none"), leading: dot() };

  /**
   * The projects in use and the task's own even archived, or none. Told only when it is another one. `ask`: as
   * `useRoutineSentence` has it.
   */
  const pickProject = async (
    value: IssueProjectRef | null,
    apply: (projectId: string | null) => void,
    ask: typeof pickOne = pickOne,
  ) => {
    const list = await known();
    if (!list) return;
    const now = value?.id ?? NO_PROJECT;
    const key = await ask({
      title: t("issues.projects.label"),
      value: now,
      options: [
        ...pickableProjects(list, value).map((p) => ({ key: p.id, label: p.name, leading: dot(p.color) })),
        none,
      ],
    });
    if (key !== null && key !== now) apply(key === NO_PROJECT ? null : key);
  };

  /** Tarefas' filter: every task (""), one project's, the archived ones marked, or the tasks with none. */
  const pickFilter = async (value: string, apply: (key: string) => void) => {
    const list = await known();
    if (!list) return;
    const key = await pickOne({
      title: t("issues.projects.label"),
      value,
      options: [
        { key: "", label: t("issues.projects.all"), leading: { kind: "icon", name: "issue" } },
        ...projectFilterRows(list).map((p) =>
          p
            ? {
                key: p.id,
                label: p.name,
                leading: dot(p.color),
                ...(p.archived ? { sub: t("issues.projects.archivedMark") } : {}),
              }
            : none,
        ),
      ],
    });
    if (key !== null) apply(key);
  };
  return { pickWho, pickProject, pickFilter };
}
