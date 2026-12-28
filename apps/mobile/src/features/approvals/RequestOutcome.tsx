import { StyleSheet, View } from "react-native";
import { FACT_MARK, LineIcon, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import type { AskAnswer } from "../chat/asks";
import { markedParts } from "../chat/logic";
import { useColors } from "../shared/hooks";

/**
 * How a request ended, where the buttons were: its mark, who decided and when; then the quiet line under it (when one
 * approved ahead goes out, the reason) and what can still be done about it (Cancel, the request it waits for).
 */
export function RequestOutcome({ answer }: { answer: AskAnswer }) {
  const c = useColors();
  const words = markedParts(answer.words)
    .map((p) => p.text)
    .join("");
  return (
    <View style={styles.outcome}>
      <View style={styles.ended}>
        <LineIcon
          variant="subhead"
          name={answer.done ? "check" : answer.refused ? "x" : "clock"}
          size={FACT_MARK}
          color={answer.done ? c.ok : answer.refused ? c.danger : c.muted}
        />
        <Text variant="subhead" style={styles.grow}>
          {answer.time ? `${words} · ${answer.time}` : words}
        </Text>
      </View>
      {answer.note ? (
        <Text variant="subhead" tone="muted">
          {answer.note}
        </Text>
      ) : null}
      {answer.actions}
    </View>
  );
}

const styles = StyleSheet.create({
  outcome: { gap: SPACE[2] },
  ended: { flexDirection: "row", alignItems: "flex-start", gap: SPACE[3] },
  grow: { flex: 1, minWidth: 0 },
});
