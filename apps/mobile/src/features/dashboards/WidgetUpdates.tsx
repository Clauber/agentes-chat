import { type WidgetUpdate, widgetPressText } from "@agenteschat/client";
import { capitalize, upperFirst, whenAt } from "@agenteschat/client/lib/format";
import { plainInline } from "@agenteschat/client/lib/markdown";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { SheetTitle, Text } from "@/ui";
import { SHEET_GAP } from "@/ui/rhythm";
import { useSheet } from "../shared/SheetHost";
import { TIMES_MOST, Times, type TimesRow } from "../shared/Times";
import { useWidgetWords } from "./hooks";
import { updateRunsOn, type WidgetHere } from "./logic";

/** What came of an update, and what else it did: a warning it sent, a change that was asked for. */
interface Said {
  words: string;
  notes: string[];
  failed: boolean;
}

/**
 * A widget's latest updates, the last one first. One that failed says why, in the agent's own words when it said it:
 * the card says only that it couldn't (ADR 0135 §22). One with more to say than its row holds opens in a tray.
 */
export function WidgetUpdates({ widget: w }: { widget: Pick<WidgetHere, "agentId" | "history"> }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const { failure } = useWidgetWords();
  const saidOf = (u: WidgetUpdate): Said => {
    const failed = u.status !== "ok";
    const own = plainInline(u.summary ?? "");
    return {
      failed,
      words: failed
        ? u.failureCode === "agent_reported" && own
          ? own
          : failure({ failure: { code: u.failureCode ?? "error", detail: u.summary || null }, agentId: w.agentId })
        : u.press
          ? widgetPressText(t, u.press)
          : own || t("widgets.panel.updated"),
      notes: [
        ...(u.alert ? [t("widgets.panel.alerted", { text: u.alert })] : []),
        ...(u.change ? [t("widgets.panel.changed", { text: u.change })] : []),
      ],
    };
  };
  const rowOf = (u: WidgetUpdate): TimesRow => {
    const said = saidOf(u);
    const notes = said.notes.join(" · ");
    return {
      id: u.id,
      at: u.at,
      words: said.words,
      sub: notes ? upperFirst(notes, i18n.language) : undefined,
      danger: said.failed,
      onPress: updateRunsOn(said.words, notes) ? () => sheet.open(<UpdateTray at={u.at} said={said} />) : undefined,
    };
  };
  return (
    <Times
      title={t("widgets.panel.history")}
      rows={(w.history ?? []).slice(0, TIMES_MOST).map(rowOf)}
      none={t("widgets.panel.noHistory")}
      loading={w.history === null}
    />
  );
}

/** One update whole. */
function UpdateTray({ at, said }: { at: string; said: Said }) {
  const { t, i18n } = useTranslation();
  return (
    <>
      <SheetTitle title={capitalize(whenAt(t, i18n.language, at), i18n.language)} />
      <View style={styles.parts}>
        <Text variant="body" tone={said.failed ? "danger" : "ink"} selectable>
          {said.words}
        </Text>
        {said.notes.map((note) => (
          <Text key={note} variant="small" tone="muted" selectable>
            {upperFirst(note, i18n.language)}
          </Text>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({ parts: { gap: SHEET_GAP } });
