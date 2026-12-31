import type { Routine, RoutineRunScript } from "@agenteschat/client";
import { useRoutineScript } from "@agenteschat/client";
import { highlightCode } from "@agenteschat/client/lib/code";
import { formatShortDate } from "@agenteschat/client/lib/format";
import { habitShown, habitStatus, routineScriptWords, runScriptLine } from "@agenteschat/client/lib/routine-script";
import { toolWords } from "@agenteschat/client/lib/work";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, StyleSheet, View } from "react-native";
import {
  CARD_PAD,
  confirmAction,
  GroupedList,
  GroupedRow,
  LineIcon,
  type RowMenuItem,
  Sheet,
  SheetTitle,
  SkeletonList,
  Text,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { CodeText, CopyButton } from "../chat/CodeCard";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useOrgId } from "../shared/hooks";
import type { useRoutineControls } from "./hooks";
import { runScriptIcon, SCRIPT_ICON, scriptChoices } from "./logic";

/** The confirm's words for each way back (the toast after it is `useRoutineControls`'s). */
const SEND_BACK = {
  stopTest: { title: "routines.script.stopTestTitle", body: "routines.script.stopTestBody" },
  undo: { title: "routines.script.undoTitle", body: "routines.script.undoBody" },
} as const;

/**
 * "Pode virar hábito", the same setting on the routine and in the edit form: the entire row changes one value. `record`:
 * what its habit has done, under it, where the page says it (`RoutineScriptRecord`).
 */
export function RoutineHabitPermission({
  routine,
  agent,
  allowed = routine.scriptsAllowed,
  disabled = false,
  record = null,
  onChange,
}: {
  routine: Routine;
  agent: string;
  allowed?: boolean;
  disabled?: boolean;
  record?: ReactNode;
  onChange: (allowed: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const shown = habitShown(routine);
  const switches = shown?.toggle && allowed !== undefined;
  if (!switches && !record) return null;
  const script = shown?.script ?? null;
  const stopping = script && script.status !== "retired" && !allowed;
  return (
    <View style={styles.habit}>
      <GroupedList>
        {switches ? (
          <GroupedRow
            key="allow"
            label={t("routines.script.allow")}
            sub={
              stopping
                ? t("routines.script.stopWhenOff", { name: agent })
                : // Its record under it says how it is going.
                  habitStatus(t, record ? null : script, agent, i18n.language)
            }
            labelLines={0}
            subLines={0}
            toggle={allowed}
            disabled={disabled}
            onPress={() => onChange(!allowed)}
          />
        ) : null}
        {record}
      </GroupedList>
    </View>
  );
}

/** What its habit has done, with its code and the way back to its agent. */
export function RoutineScriptRecord({
  routine: r,
  title,
  agent,
  controls,
}: {
  routine: Routine;
  title: string;
  agent: string;
  controls: ReturnType<typeof useRoutineControls>;
}) {
  const { t, i18n } = useTranslation();
  const [reading, setReading] = useState(false);
  const choices = scriptChoices(r);
  if (!choices?.script) return null;
  const { script, back } = choices;
  const words = routineScriptWords(t, script, agent, i18n.language);
  const items: RowMenuItem[] = [];
  if (choices.read) items.push({ icon: "code", label: t("routines.script.see"), onPress: () => setReading(true) });
  if (back)
    items.push({
      icon: "undo",
      label: t(`routines.script.${back}`),
      disabled: controls.action.isPending,
      onPress: () =>
        confirmAction({
          title: t(SEND_BACK[back].title, { name: title }),
          text: t(SEND_BACK[back].body, { agent }),
          action: t(`routines.script.${back}`),
          destructive: false,
          onConfirm: () => controls.undoScript(back === "stopTest"),
        }),
    });
  return (
    <>
      <GroupedRow
        icon={SCRIPT_ICON[script.status]}
        label={words.title}
        labelLines={0}
        sub={script.retired ? `${formatShortDate(i18n.language, script.retired.at)} · ${words.line}` : words.line}
        subLines={0}
        actions={items.length ? { label: t("common.more"), title: t("routines.script.title"), items } : undefined}
      />
      {choices.read ? (
        <ScriptCode
          routine={r}
          title={title}
          summary={script.summary}
          open={reading}
          onClose={() => setReading(false)}
        />
      ) : null}
    </>
  );
}

/**
 * Its code, read when the sheet opens: what it does in its agent's words, the reads it names, then the code itself as
 * the conversation's code sheet draws it (highlighted, numbered, sideways), copied from the bar.
 */
function ScriptCode({
  routine: r,
  title,
  summary,
  open,
  onClose,
}: {
  routine: Routine;
  title: string;
  summary: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const code = useRoutineScript(useOrgId(), r.id, open);
  const text = code.data?.code ?? null;
  const lines = useMemo(() => (text === null ? [] : highlightCode(text, "js")), [text]);
  return (
    <Sheet open={open} onClose={onClose}>
      <SheetTitle
        title={t("routines.script.codeTitle", { name: title })}
        subtitle={summary ?? undefined}
        trailing={text !== null ? <CopyButton text={text} soft /> : undefined}
      />
      {code.isError ? (
        <LoadFailed error={code.error} onRetry={() => void code.refetch()} />
      ) : code.data === undefined ? (
        <SkeletonList rows={3} />
      ) : code.data ? (
        <>
          {code.data.tools.length > 0 ? (
            <Text variant="footnote" tone="muted">
              {t("routines.script.reads", {
                tools: code.data.tools.map((tool) => toolWords(t, tool, i18n.language)).join(", "),
              })}
            </Text>
          ) : null}
          <GroupedList>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.code}>
              <CodeText lines={lines} numbered />
            </ScrollView>
          </GroupedList>
        </>
      ) : null}
    </Sheet>
  );
}

/** What a run's script did, under the run's outcome in the routine's history; nothing for a run without one. */
export function RunScriptLine({ mark }: { mark: RoutineRunScript | undefined }) {
  const { t } = useTranslation();
  const c = useColors();
  const line = runScriptLine(t, mark);
  if (!line) return null;
  return (
    <View style={styles.run}>
      {/* On the line's first row of letters, as the routine's other notes. */}
      <LineIcon variant="footnote" name={runScriptIcon(mark)} size={14} color={c.muted} />
      <Text variant="footnote" tone="muted" style={styles.shrink}>
        {line}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  habit: { marginTop: SPACE[4] },
  code: { paddingHorizontal: CARD_PAD, paddingVertical: SPACE[3] },
  // The web's icon line: 8 between the icon and its words.
  run: { flexDirection: "row", alignItems: "flex-start", gap: SPACE[2] },
  shrink: { flexShrink: 1, minWidth: 0 },
});
