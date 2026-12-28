import { upperFirst } from "@agenteschat/client/lib/format";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { type IconName, LIST_PREVIEW, LineIcon, TakesOver, Text, type TextTone, useChanges, weights } from "@/ui";
import { useColors } from "../shared/hooks";
import { lineWords, type RowLine } from "./rowFacts";

/**
 * The second line of a row about somebody (a conversation's, an agent's in Agentes): one thing, whose new words fade in
 * where the old ones stood (what only ticks, as how long, just changes).
 */
export function SecondLine({ line, fresh, lines }: { line: RowLine; fresh: boolean; lines: number }) {
  const changes = useChanges(lineWords(line));
  const words = <LineWords line={line} fresh={fresh} lines={lines} />;
  return changes === 0 ? words : <TakesOver key={changes}>{words}</TakesOver>;
}

/** The mark before the words of a line that has one. */
const MARKS = { away: "clock", unsent: "clock", call: "call", locked: "lock" } as const satisfies Partial<
  Record<RowLine["kind"], IconName>
>;

/** What the second line says, in one tone: quiet, or in the ink when it is new or waits on you. */
function LineWords({ line: l, fresh, lines }: { line: RowLine; fresh: boolean; lines: number }) {
  const { i18n } = useTranslation();
  const c = useColors();
  const say = (tone: TextTone, words: ReactNode) => (
    <Text variant="small" tone={tone} numberOfLines={lines} style={[LIST_PREVIEW, styles.shrink]}>
      {words}
    </Text>
  );
  switch (l.kind) {
    case "draft":
      return say(
        "muted",
        <>
          <Text variant="small" tone="ink" style={[LIST_PREVIEW, styles.lead]}>
            {l.lead}
          </Text>
          {` ${l.text}`}
        </>,
      );
    case "wait":
      return say(
        "ink",
        <>
          <Text variant="small" tone="ink" style={[LIST_PREVIEW, styles.lead]}>
            {l.lead}
          </Text>
          {` ${l.text}`}
        </>,
      );
    case "state": {
      // It starts the line: its first letter up, as every status word that does ("Waiting for you").
      const word = (
        <Text
          variant="small"
          tone={l.tone === "quiet" ? "muted" : "ink"}
          style={[LIST_PREVIEW, l.tone === "you" ? styles.lead : null]}
        >
          {upperFirst(l.word, i18n.language)}
        </Text>
      );
      return (
        <View style={styles.marked}>
          {l.clock ? <LineIcon name="clock" size={15} color={c.faint} variant="small" text={LIST_PREVIEW} /> : null}
          {say(
            "muted",
            <>
              {word}
              {l.rest}
            </>,
          )}
        </View>
      );
    }
    case "link":
      return say(
        "muted",
        <>
          {`${l.text} · `}
          <Text variant="small" tone="ink" style={[LIST_PREVIEW, styles.lead]}>
            {l.act}
          </Text>
        </>,
      );
    case "away":
    case "unsent":
    case "call":
    case "locked":
      return (
        <View style={styles.marked}>
          <LineIcon
            name={MARKS[l.kind]}
            size={15}
            color={l.kind === "call" ? c.ok : c.faint}
            variant="small"
            text={LIST_PREVIEW}
          />
          {say(fresh ? "ink" : "muted", l.text)}
        </View>
      );
    case "doing":
      return say("ink", l.text);
    default:
      return say(fresh ? "ink" : "muted", l.lead ? `${l.lead}: ${l.text}` : l.text);
  }
}

const styles = StyleSheet.create({
  shrink: { flexShrink: 1 },
  // The mark is as tall as a line of the words and stays on their first.
  marked: { flexDirection: "row", alignItems: "flex-start", gap: 4, minWidth: 0 },
  lead: { fontWeight: weights.semibold },
});
