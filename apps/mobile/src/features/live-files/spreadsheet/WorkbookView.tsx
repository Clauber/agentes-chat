import { sheetLocale, type WorkbookData } from "@agenteschat/live/spreadsheet";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Filters, SCREEN_X, Text, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { chosenWords } from "./cell-acts";
import { dataGridSource, workbookTabs } from "./model";
import { type GridSelection, SheetGrid } from "./SheetGrid";

/**
 * A workbook shown read-only on the phone (ADR 0198): an uploaded Excel, OpenDocument or CSV file as the server read
 * it, or an old table, drawn by the same grid as a live spreadsheet, with its sheets as chips and, under them, what the
 * chosen cells hold or come to. `footer`: what the screen offers under it (Edit as a spreadsheet).
 */
export function WorkbookView({ workbook, footer }: { workbook: WorkbookData; footer?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const locale = useMemo(() => sheetLocale(i18n.language || "en"), [i18n.language]);
  const tabs = useMemo(() => workbookTabs(workbook), [workbook]);
  const [picked, setPicked] = useState("0");
  const index = Math.max(0, Math.min(Number(picked) || 0, workbook.sheets.length - 1));
  const sheet = workbook.sheets[index];
  const source = useMemo(() => (sheet ? dataGridSource(sheet, locale, String(index)) : null), [sheet, locale, index]);
  const start = (s: typeof source): GridSelection => {
    const row = s?.layout.frozenRows ?? 0;
    const col = s?.layout.frozenCols ?? 0;
    return { row, col, box: { r1: row, c1: col, r2: row, c2: col } };
  };
  const [selection, setSelection] = useState<GridSelection>(() => start(source));
  // biome-ignore lint/correctness/useExhaustiveDependencies: another sheet starts at its first cell.
  useEffect(() => setSelection(start(source)), [index]);
  const says = useMemo(
    () => source && chosenWords(t, i18n.language, source, selection),
    [t, i18n.language, source, selection],
  );
  if (!source || !says) return null;
  const { over, shown, empty } = says;
  return (
    <View style={styles.fill}>
      <View style={styles.fill}>
        <SheetGrid source={source} selection={selection} onSelect={setSelection} />
      </View>
      {tabs.length > 1 ? (
        <View style={[styles.tabs, { backgroundColor: c.bg }]}>
          <Filters
            items={tabs.map((tab) => ({ key: tab.id, label: tab.name }))}
            value={String(index)}
            onChange={setPicked}
          />
        </View>
      ) : null}
      <View
        accessible
        accessibilityLabel={over ? `${over}, ${shown}` : shown}
        style={[styles.says, { backgroundColor: c.bg, borderTopColor: c.separator }]}
      >
        {over ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {over}
          </Text>
        ) : null}
        <Text variant="callout" tone={empty ? "faint" : "ink"} numberOfLines={1}>
          {shown}
        </Text>
      </View>
      {footer}
      <View style={{ height: insets.bottom, backgroundColor: c.bg }} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  tabs: { paddingTop: SPACE[2] },
  says: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: SCREEN_X, paddingVertical: SPACE[2] },
});
