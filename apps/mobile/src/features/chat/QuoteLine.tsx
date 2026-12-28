import type { ReplyRef } from "@agenteschat/client";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { FADE_IN, Icon, PressScale, Text, useTheme } from "@/ui";
import { COMPOSER_FILE_RADIUS, FIELD_COLUMNS } from "@/ui/Composer";
import { SPACE } from "@/ui/rhythm";
import { useColors } from "../shared/hooks";
import { COMPACT_FACE, MSG_INSET, rowBodyInset } from "./logic";
import type { RowLook } from "./look";
import { type Quoted, type QuotedMessage, ReplyCard } from "./OriginalCard";
import { useRowEnv } from "./row-env";

/** The middle of a compact row's face, where the curve to its quote starts. */
const FACE_MIDDLE = MSG_INSET + COMPACT_FACE / 2;

/** Where a line above a row starts: at the row's words. */
export const aboveInset = (look: RowLook) => rowBodyInset(look).left;

/**
 * What a row answers, above it: joined to a compact row's face by a small curve that ends at the author's line; a row
 * with no face beside its first line has it at its words, no curve. A bubble and a page have it inside the message.
 */
export function QuoteAbove({
  look,
  reply,
  onJump,
  gap,
}: {
  look: RowLook;
  reply: Quoted;
  /** It stands for its row: the row's gap goes above it. */
  gap: number;
  onJump?: (reply: ReplyRef) => void;
}) {
  const c = useColors();
  const start = aboveInset(look);
  return (
    <View style={[styles.above, { paddingLeft: start, marginTop: gap }]}>
      {look.faces && look.style === "compact" ? (
        <View style={[styles.curve, { left: FACE_MIDDLE - 1, width: start - FACE_MIDDLE - 4, borderColor: c.line2 }]} />
      ) : null}
      <ReplyCard reply={reply} onJump={onJump} style={styles.fit} />
    </View>
  );
}

/** What the next message is about, the field's own first row (`Composer`'s `quote`), its × over the send button. */
export function ComposerQuote({
  title,
  cancelLabel,
  onCancel,
}: {
  title: string;
  cancelLabel: string;
  onCancel: () => void;
}) {
  const { reducedMotion } = useTheme();
  return (
    <Animated.View
      entering={reducedMotion ? undefined : FADE_IN}
      // Its box takes the ×'s slop too, as the field's own buttons' boxes do (Android).
      hitSlop={FIELD_COLUMNS.inset}
      style={styles.quote}
    >
      <Text variant="subhead" numberOfLines={1} style={styles.title}>
        {title}
      </Text>
      <Cancel label={cancelLabel} onPress={onCancel} />
    </Animated.View>
  );
}

function Cancel({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <PressScale
      to={0.9}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={FIELD_COLUMNS.inset}
      style={styles.quoteX}
    >
      <View style={styles.center}>
        <Icon name="x" size={18} color={colors.muted} />
      </View>
    </PressScale>
  );
}

/** The message the next one answers, in the field: the card it is once sent, as the passages quoted there are. */
export function ReplyQuote({
  reply,
  onJump,
  onCancel,
}: {
  reply: ReplyRef;
  onJump?: (reply: QuotedMessage) => void;
  onCancel: () => void;
}) {
  const { t } = useRowEnv();
  const { colors, reducedMotion } = useTheme();
  return (
    <Animated.View
      entering={reducedMotion ? undefined : FADE_IN}
      style={[styles.answered, { backgroundColor: colors.plate }]}
    >
      <ReplyCard reply={reply} onJump={onJump} answering style={styles.bare} />
      <Cancel label={t("channel.cancelReply")} onPress={onCancel} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // No wider than what it says, up to the row's words.
  fit: { alignSelf: "flex-start", maxWidth: "100%" },
  above: { paddingRight: 16 },
  curve: {
    position: "absolute",
    top: SPACE[4],
    bottom: -3,
    borderTopWidth: 2,
    borderLeftWidth: 2,
    borderTopLeftRadius: 7,
  },
  // Its words start where the capsule's corner has straightened, its × stands over the send button.
  quote: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[2],
    minHeight: FIELD_COLUMNS.button,
    paddingLeft: SPACE[3],
  },
  title: { flex: 1, minWidth: 0, fontWeight: "600" },
  answered: { flexDirection: "row", alignItems: "flex-start", borderRadius: COMPOSER_FILE_RADIUS },
  // The plate is its row's, which holds the × too.
  bare: { flex: 1, minWidth: 0, backgroundColor: "transparent" },
  quoteX: { width: FIELD_COLUMNS.button, height: FIELD_COLUMNS.button, borderRadius: FIELD_COLUMNS.button / 2 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
