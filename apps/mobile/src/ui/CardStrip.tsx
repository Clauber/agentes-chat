import { type ReactNode, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useReadableSide } from "./area";
import { STRIP_GAP, stripStops } from "./card-strip";
import { Icon, type IconName } from "./Icon";
import { Pressable } from "./Pressable";
import { PAGE_X } from "./page";
import { FLOAT, SPACE } from "./rhythm";
import { SideScroll } from "./SideScroll";
import { Text } from "./Text";
import { useTheme } from "./theme";

export interface CardStripProps {
  /** What it holds, for a screen reader. */
  label: string;
  /** How wide each card is, in their order: a swipe stops with one of them at the page's edge. */
  widths: readonly number[];
  /** The room over the cards and under them. */
  room?: { top: number; bottom: number };
  /** The least it is tall, that room included: what keeps it steady while cards leave it. */
  least?: number;
  children: ReactNode;
}

/** Right under a place's bar, over the words of its list. */
const UNDER_BAR = { top: SPACE[2], bottom: SPACE[3] } as const;

/**
 * A strip's box, from one side of the screen to the other over the margins the page gives what it holds (the system's
 * sides, a large screen's own), and in it the page's edges, where its first card stands and its last one stops.
 */
export function useStripSides() {
  const { left, right } = useSafeAreaInsets();
  const side = useReadableSide();
  return useMemo(
    () => ({
      box: { marginLeft: -left - side, marginRight: -right - side },
      edges: { paddingLeft: left + side + PAGE_X, paddingRight: right + side + PAGE_X },
    }),
    [left, right, side],
  );
}

/**
 * What lives at the top of a place, as cards side by side: the widgets over Conversas, what waits for you in the inbox,
 * who works now, the last files. The next one peeks past the screen's edge, so it reads as one that goes on; the cards
 * are as tall as the tallest of them. It ends on round buttons (`StripButton`) when there is more to do with them.
 */
export function CardStrip({ label, widths, room = UNDER_BAR, least = 0, children }: CardStripProps) {
  const { box, edges } = useStripSides();
  return (
    <SideScroll
      accessibilityLabel={label}
      snapToOffsets={stripStops(widths)}
      decelerationRate="fast"
      // Cards run off the screen's edge whole: a fade there would paint the page's colour over the sky behind them.
      fade={null}
      style={box}
      contentContainerStyle={[
        styles.strip,
        edges,
        { paddingTop: room.top, paddingBottom: room.bottom, minHeight: least },
      ]}
    >
      {children}
    </SideScroll>
  );
}

/** A round button at a strip's end, its word under it; `said` is what a screen reader reads when the word is short. */
export function StripButton({
  icon,
  label,
  said,
  onPress,
}: {
  icon: IconName;
  label: string;
  said?: string;
  onPress: () => void;
}) {
  const { colors: c, shadows, paper } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={said ?? label}
      style={({ pressed }) => [styles.end, pressed && styles.pressed]}
    >
      <View
        style={[
          styles.round,
          { backgroundColor: c.raised },
          // On a screen's paper it is one soft step off it, as its cards; over Conversas a white plate, as the widgets.
          paper ? null : { boxShadow: `0px 0px 0px 0.5px ${c.line2}, ${shadows.e1}` },
        ]}
      >
        <Icon name={icon} size={20} color={c.ink2} />
      </View>
      <Text variant="footnote" tone="muted" style={styles.word} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

const ROUND = FLOAT + SPACE[1];

const styles = StyleSheet.create({
  strip: { gap: STRIP_GAP },
  end: { width: 84, alignItems: "center", justifyContent: "center", gap: SPACE[2] },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: "center", justifyContent: "center" },
  word: { fontWeight: "500", textAlign: "center" },
  pressed: { opacity: 0.7 },
});
