import { type Actor, type Agent, useStartAgentOnTask } from "@agenteschat/client";
import { approvalsLevelOf, asksLine } from "@agenteschat/client/lib/approvals-level";
import { errorText } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { DatePicker, Icon } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import "./issues.css";

/** The due date as the app picks dates everywhere, 32 tall like the small buttons beside it. */
export function DueDate({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const { t, i18n } = useTranslation();
  return (
    <DatePicker
      size="sm"
      value={value}
      onChange={onChange}
      onClear={() => onChange(null)}
      placeholder={t("issues.due")}
      aria-label={t("issues.due")}
      locale={i18n.language}
      labels={{
        previousMonth: t("common.previousMonth"),
        nextMonth: t("common.nextMonth"),
        choose: t("common.chooseDate"),
        clear: t("issues.removeDue"),
      }}
    />
  );
}

/** Under a new task's fields: the agent picked starts as the task is created, and what it asks before doing. */
export function AgentStartsNote({ agent, all = false }: { agent: Agent; all?: boolean }) {
  const { t } = useTranslation();
  return (
    <p className="issue-agent-note ac-iconline">
      <Icon name="shield" size={14} />
      <span>
        {t("common.joinSentences", {
          a: t(all ? "issues.form.agentStartsAll" : "issues.form.agentStarts", agentGrammar(agent.name)),
          b: asksLine(t, t("issues.form.asks"), approvalsLevelOf(agent), agent),
        })}
      </span>
    </p>
  );
}

/** "Pedir" right after creating: when it can't start, the toast says why, with Pedir de novo. */
export function useStartPickedAgent() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const start = useStartAgentOnTask(org.id);
  const startAgent = (
    task: { id: string; number: number; assignees: Actor[] },
    picked: { id: string; name: string },
    again = false,
  ) => {
    const g = agentGrammar(picked.name);
    start.mutateAsync({ issueId: task.id, agentId: picked.id, assignees: task.assignees }).then(
      () => again && toast.show(t("issues.asked", g)),
      (error: unknown) =>
        toast.show(
          t("issues.form.notStarted", { number: task.number, ...g }),
          "error",
          { label: t("issues.form.askAgain"), run: () => startAgent(task, picked, true) },
          errorText(t, error, i18n.language),
        ),
    );
  };
  return startAgent;
}
