import { type Actor, useAiStatus } from "@agenteschat/client";
import { dueLabel, upperFirst } from "@agenteschat/client/lib/format";
import { assigneeNames } from "@agenteschat/client/lib/issues";
import { aiStateOf } from "@agenteschat/client/lib/no-ai";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { GROUPED_ROW, GroupedFooter, GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { Face } from "../shared/Face";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { pickDue } from "./pick-due";
import { useTaskPicks } from "./useTaskPicks";

/** Who does a task that is about to be made: several at once, and the first agent picked is said to start with it. */
export function TaskWho({ value, onChange }: { value: readonly Actor[]; onChange: (who: Actor[]) => void }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const meId = useMeId();
  const ai = useAiStatus(useOrgId());
  const { pickWho } = useTaskPicks();
  const nameOf = (a: Actor) => (a.type === "person" && a.id === meId ? t("mobile.issues.you") : dir.nameOf(a));
  const [only] = value;
  const role = value.length === 1 && only?.type === "agent" ? dir.agentById.get(only.id)?.role : undefined;
  const starter = value.find((a) => a.type === "agent");
  return (
    <View>
      <GroupedHeader>{t("mobile.issues.form.who")}</GroupedHeader>
      <GroupedList>
        <GroupedRow
          label={only ? assigneeNames(t, value.map(nameOf)) : t("mobile.issues.nobody")}
          leading={only ? <Face who={only} size={GROUPED_ROW.lead} live={false} /> : undefined}
          icon={only ? undefined : "agent"}
          value={role || undefined}
          menu
          onPress={() => void pickWho(value, onChange)}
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
  );
}

/** By when, a row of the task's facts. */
export function TaskDue({ value, onChange }: { value: string | null; onChange: (due: string | null) => void }) {
  const { t, i18n } = useTranslation();
  const ask = async () => {
    const day = await pickDue(t, value);
    if (day !== undefined) onChange(day);
  };
  return (
    <GroupedRow
      icon="clock"
      label={t("mobile.issues.form.due")}
      value={
        value ? upperFirst(dueLabel(t, i18n.language, value), i18n.language) : t("mobile.issues.form.dueChoice.none")
      }
      menu
      onPress={() => void ask()}
    />
  );
}
