import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { IconButton, type IconName, LineIcon, PAGE_X, Text, textLineOf, WordsBones } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useFontScale } from "@/ui/text-scale";
import { useColors } from "../shared/hooks";
import { useSurface } from "../shared/parts";

/** `IconButton`'s box. */
const CLOSE = 40;

const closed = new Set<string>();

/** A notice the person closed stays closed until the app starts again. `id` says which, so another one still shows. */
export function useNoticeClosed(id: string) {
  const [, redraw] = useState(id);
  return {
    closed: closed.has(id),
    close: () => {
      closed.add(id);
      redraw(`${id} closed`);
    },
  };
}

/**
 * A notice on top of Conversas: a neutral card, what happened in bold beside its icon, the detail under it, then its
 * buttons (`children`). `more`: a second thought in a paragraph of its own, its words' room kept while they load.
 * `waiting`: it waits on the person (its icon in ink), else it only tells (muted): on the home nothing is said in
 * amber. `onClose`: it can wait, so it has a ×.
 */
export function HomeNotice({
  icon,
  waiting = false,
  title,
  sub,
  more,
  onClose,
  children,
}: {
  icon: IconName;
  waiting?: boolean;
  title: string;
  sub?: string;
  more?: { words: string; loading: boolean } | null;
  onClose?: () => void;
  children?: ReactNode;
}) {
  const c = useColors();
  const surface = useSurface();
  const { t } = useTranslation();
  // The close's middle on the title's first line, as the icon across from it.
  const closeTop = textLineOf("callout", useFontScale()).middle - CLOSE / 2;
  const said = [sub, more?.loading ? null : more?.words].filter(Boolean).join(" ");
  return (
    <View style={styles.list}>
      <View style={[styles.card, surface]} accessibilityLiveRegion="polite">
        <View style={styles.top}>
          <View
            style={styles.line}
            accessible
            accessibilityRole="summary"
            accessibilityLabel={said ? `${title}. ${said}` : title}
          >
            <LineIcon name={icon} variant="callout" size={16} color={waiting ? c.ink : c.muted} />
            <View style={styles.tx}>
              <Text variant="callout" tone="ink" style={styles.bold}>
                {title}
              </Text>
              {sub ? (
                <Text variant="small" tone="muted">
                  {sub}
                </Text>
              ) : null}
              {more ? (
                <View style={styles.more}>
                  {more.loading ? (
                    <WordsBones variant="small">{more.words}</WordsBones>
                  ) : (
                    <Text variant="small" tone="muted">
                      {more.words}
                    </Text>
                  )}
                </View>
              ) : null}
            </View>
          </View>
          {onClose ? (
            <View style={[styles.close, { marginTop: closeTop }]}>
              <IconButton icon="x" label={t("common.close")} onPress={onClose} />
            </View>
          ) : null}
        </View>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: PAGE_X, paddingTop: 4, paddingBottom: 8 },
  card: { borderRadius: 20, paddingHorizontal: 12, paddingVertical: 12, gap: 12 },
  top: { flexDirection: "row", alignItems: "flex-start", gap: 4 },
  line: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: 8 },
  tx: { flex: 1, minWidth: 0 },
  more: { paddingTop: SPACE[1] },
  bold: { fontWeight: "600" },
  // The × stands as far from the card's edge as the icon across from it, and the button doesn't grow the card.
  close: { marginBottom: -8, marginRight: -12 },
});
