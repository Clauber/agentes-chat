import { capitalize, whenAt } from "@agenteschat/client/lib/format";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import {
  Button,
  CHROME_MAX_SCALE,
  GroupedHeader,
  PAGE_X,
  RowPressable,
  SCREEN_X,
  SkeletonList,
  Text,
  TOUCH,
  useReducedMotion,
} from "@/ui";
import { AMONG_OTHERS } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { textLineOf } from "@/ui/Text";
import { useFontScale } from "@/ui/text-scale";
import { useWhen } from "./hooks";

/** One of the times something was done. */
export interface TimesRow {
  id: string;
  at: string;
  /** What came of it, in two lines at most. */
  words: string;
  /** What else there is to know of it, quiet, under the words. */
  sub?: string | undefined;
  /** It went wrong. */
  danger?: boolean;
  /** To what more there is to it. With none it answers no finger. */
  onPress?: (() => void) | undefined;
}

/** Few at first: what one opens the page to see. The rest come at a press, at most these many. */
const FIRST = 5;
export const TIMES_MOST = 30;

/**
 * What was done lately with what the page is about, the latest first (a routine's runs, where a skill was used): when,
 * and what came of it. What more there is to one opens at a press.
 */
export function Times({
  title,
  rows,
  none,
  loading = false,
}: {
  title: string;
  rows: readonly TimesRow[];
  /** Said while there are none. */
  none: string;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const [all, setAll] = useState(false);
  const shown = rows.slice(0, all ? TIMES_MOST : FIRST);
  return (
    <View>
      <View style={styles.head}>
        <GroupedHeader>{title}</GroupedHeader>
      </View>
      {shown.length === 0 ? (
        loading ? (
          // Loading: the rows' own shape, never a spinner.
          <SkeletonList rows={2} />
        ) : (
          <Text variant="small" tone="muted" style={styles.none}>
            {none}
          </Text>
        )
      ) : null}
      {/* One that comes while the page is open makes its room over the others; what was there when it loaded doesn't. */}
      <LayoutAnimationConfig skipEntering>
        {shown.map((row) => (
          <Animated.View key={row.id} {...(reduced ? {} : AMONG_OTHERS)}>
            <Row {...row} />
          </Animated.View>
        ))}
      </LayoutAnimationConfig>
      {!all && rows.length > FIRST ? (
        <View style={styles.more}>
          <Button variant="text" size="sm" muted label={t("channel.long.more")} onPress={() => setAll(true)} />
        </View>
      ) : null}
    </View>
  );
}

function Row({ at, words, sub, danger = false, onPress }: TimesRow) {
  const { t, i18n } = useTranslation();
  const when = useWhen();
  const scale = useFontScale();
  // Beside large letters the date takes too much of the line.
  const under = scale > CHROME_MAX_SCALE;
  const inside = (
    <>
      <Text variant="footnote" tone="muted" style={under ? null : { width: DATE * scale }}>
        {when.short(at)}
      </Text>
      <View style={under ? null : styles.words}>
        <Text variant="small" tone={danger ? "danger" : "ink"} numberOfLines={under ? undefined : 2}>
          {words}
        </Text>
        {sub ? (
          <Text variant="footnote" tone="muted" numberOfLines={under ? undefined : 1}>
            {sub}
          </Text>
        ) : null}
      </View>
    </>
  );
  // The date's small letters stand on the first line of the words.
  const row = [styles.row, under ? styles.under : null];
  const label = [capitalize(whenAt(t, i18n.language, at), i18n.language), words, sub].filter(Boolean).join(", ");
  if (!onPress)
    return (
      <View accessible accessibilityLabel={label} style={row}>
        {inside}
      </View>
    );
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      lit={{ inset: SPACE[2], corner: SPACE[4] }}
      style={row}
    >
      {inside}
    </RowPressable>
  );
}

/** The dates' column, up to the words. */
const DATE = 72;
const ROW_Y = (TOUCH - textLineOf("small", 1).height) / 2;
const styles = StyleSheet.create({
  head: { paddingHorizontal: SCREEN_X },
  none: { paddingHorizontal: PAGE_X },
  row: { flexDirection: "row", alignItems: "baseline", paddingHorizontal: PAGE_X, paddingVertical: ROW_Y },
  under: { flexDirection: "column", alignItems: "stretch", gap: SPACE[1] },
  words: { flex: 1, minWidth: 0 },
  more: { paddingHorizontal: PAGE_X },
});
