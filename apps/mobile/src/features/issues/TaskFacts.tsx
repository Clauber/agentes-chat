import type { Issue } from "@agenteschat/client";
import { dueLabel, dueTone, firstName } from "@agenteschat/client/lib/format";
import { assigneeNames, isOpen } from "@agenteschat/client/lib/issues";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { FacePile, Icon, type IconName, PressScale, SCREEN_X, Text, useFontScale } from "@/ui";
import { GROUPED_ROW, SPACE } from "@/ui/rhythm";
import type { TextTone } from "@/ui/Text";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { Face } from "../shared/Face";
import { useColors, useDirectory } from "../shared/hooks";
import { useWhoSeesLabel } from "../shared/WhoSees";
import { ProjectDot } from "./parts";
import { StateMark } from "./StateMark";
import type { useIssuePickers } from "./useTaskEdits";

/** Faces of a task several have, at most: the words beside them say how many more. */
const FACES = 3;

/**
 * What one changes of a task, two to a line, each saying how it is now and opening its choices: its state, who does it,
 * when it is for and how urgent it is, then its project and who sees it once they are set. One that is still at its
 * default says so in quiet words.
 */
export function TaskFacts({ issue: i, pickers }: { issue: Issue; pickers: ReturnType<typeof useIssuePickers> }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const dir = useDirectory();
  const whoSees = useWhoSeesLabel();
  const audience = i.audience ?? { mode: "everyone" as const };
  const who = i.assignees;
  const names = who.map((a) => dir.nameOf(a));
  const due = i.dueDate;
  const late = Boolean(due && isOpen(i) && dueTone(due) === "late");
  return (
    <View style={styles.facts}>
      <Fact
        label={t("issues.column")}
        value={pickers.column ? pickers.columnLabel(pickers.column) : t(`issues.status.${i.status}`)}
        mark={<StateMark status={i.status} />}
        onPress={pickers.pickColumn}
      />
      <Fact
        label={t("issues.form.assignee")}
        value={who.length > 0 ? assigneeNames(t, names) : t("issues.noAssignee")}
        // Beside their faces there is room for what each goes by, and it is said whole: "Tito, Ana e mais 2".
        short={who.length > 1 ? assigneeNames(t, names.map(firstName)) : undefined}
        tone={who.length > 0 ? "ink" : "muted"}
        mark={
          who.length > 1 ? (
            <FacePile size={LEAD} ground={c.raised}>
              {who.slice(0, FACES).map((a) => (
                <Face key={`${a.type}:${a.id}`} who={a} size={LEAD} live={false} />
              ))}
            </FacePile>
          ) : who[0] ? (
            <Face who={who[0]} size={LEAD} live={false} />
          ) : (
            <FactIcon name="person" />
          )
        }
        onPress={pickers.pickAssignee}
      />
      <Fact
        label={t("issues.due")}
        value={due ? dueLabel(t, i18n.language, due) : t("issues.noDue")}
        tone={late ? "danger" : due ? "ink" : "muted"}
        mark={<FactIcon name="calendar" late={late} />}
        onPress={pickers.pickDue}
      />
      <Fact
        label={t("issues.form.priority")}
        value={t(`issues.priority.${i.priority}`)}
        tone={i.priority === "normal" ? "muted" : "ink"}
        mark={<FactIcon name="flag" />}
        onPress={pickers.pickPriority}
      />
      {i.project ? (
        <Fact
          label={t("issues.projects.label")}
          value={i.project.name}
          mark={<ProjectDot color={i.project.color} />}
          onPress={pickers.pickProject}
        />
      ) : null}
      {audience.mode === "people" ? (
        <Fact
          label={t("whoSees.label")}
          value={whoSees(audience)}
          mark={<FactIcon name="lock" />}
          onPress={pickers.pickWhoSees}
        />
      ) : null}
    </View>
  );
}

function FactIcon({ name, late = false }: { name: IconName; late?: boolean }) {
  const c = useColors();
  return <Icon name={name} size={20} color={late ? c.danger : c.ink2} />;
}

function Fact({
  label,
  value,
  short = value,
  tone = "ink",
  mark,
  onPress,
}: {
  label: string;
  value: string;
  /** What is drawn of it, when that is less than what is read out. */
  short?: string | undefined;
  tone?: TextTone;
  mark: ReactNode;
  onPress: () => void;
}) {
  const c = useColors();
  // Two to a line leave no room for large letters.
  const alone = useFontScale() > CHROME_MAX_SCALE;
  return (
    <PressScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      style={[styles.fact, { flexBasis: alone ? "100%" : "45%", backgroundColor: c.raised }]}
      contentStyle={styles.inside}
    >
      <View style={styles.mark}>{mark}</View>
      <Text variant="cardTitle" tone={tone} numberOfLines={2} style={styles.words}>
        {short}
      </Text>
    </PressScale>
  );
}

/** What leads a fact stands in one column, as wide as a face. */
const LEAD = 22;
const styles = StyleSheet.create({
  facts: { flexDirection: "row", flexWrap: "wrap", gap: SPACE[2], paddingHorizontal: SCREEN_X },
  fact: { flexGrow: 1, borderRadius: 18, borderCurve: "continuous" },
  inside: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[2],
    minHeight: GROUPED_ROW.minHeight,
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[2],
  },
  mark: { minWidth: LEAD, alignItems: "center" },
  words: { flex: 1, minWidth: 0 },
});
