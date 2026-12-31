import { type DiffKind, type DiffLine, diffBlocks } from "@agenteschat/ui/diff";
import { Fragment, type ReactNode } from "react";
import { Text as RNText, StyleSheet, View } from "react-native";
import { withAlpha } from "./palette";
import { SPACE } from "./rhythm";
import { Text, useSystemText } from "./Text";
import { fonts, useTheme } from "./theme";

/** Between a word taken out and the one that came in its place, or they read as one. */
const APART = "\u2009";

/**
 * A line diff drawn as the web's, as GitHub shows a change: added lines on green, removed ones on red, struck through
 * (the tint alone says which). `prose`: words, not code, so no mono (a proposed change to a text). With `render` and `folded`,
 * words in Markdown: each run of lines drawn as one block by `render` (told which kind, so a removed one reads muted),
 * long unchanged runs folded to the line beside each change, `folded` saying how many; without `folded`, the text whole
 * as the page reads it, only what changed on its band. `words`: a text read in one flow (`diffWords`), its changes marked
 * in place, and what a screen reader hears before each.
 */
export function DiffView({
  lines,
  prose = false,
  render,
  folded,
  words: flow,
}: {
  lines: DiffLine[];
  prose?: boolean;
  render?: (text: string, kind: DiffKind) => ReactNode;
  folded?: (count: number) => string;
  words?: { added: string; removed: string };
}) {
  const { colors } = useTheme();
  // Words (a proposed change to a text) are the footnote on the scale, grown with the person's text size; code keeps mono.
  const words = useSystemText("footnote");
  const band = (kind: DiffKind) =>
    kind === "add"
      ? { backgroundColor: withAlpha(colors.ok, 0.12) }
      : kind === "del"
        ? { backgroundColor: withAlpha(colors.danger, 0.1) }
        : null;
  if (flow) {
    return (
      <Text
        accessibilityLabel={lines
          .map((l) => (l.kind === "same" ? l.text : `${l.kind === "add" ? flow.added : flow.removed}${l.text}`))
          .join(" ")}
      >
        {lines.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: runs are positional
          <Fragment key={i}>
            {l.kind === "add" && lines[i - 1]?.kind === "del" ? APART : null}
            <RNText style={[band(l.kind), l.kind === "del" && [styles.removed, { color: colors.muted }]]}>
              {l.text}
            </RNText>
          </Fragment>
        ))}
      </Text>
    );
  }
  if (render && folded) {
    return (
      <View style={[styles.diff, { borderColor: colors.line }]}>
        {diffBlocks(lines).map((b, i) =>
          b.kind === "fold" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks are positional
            <RNText key={i} style={[words, styles.fold, { color: colors.muted, backgroundColor: colors.sunken }]}>
              {folded(b.count)}
            </RNText>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks are positional
            <View key={i} style={[styles.edge, styles.block, band(b.kind)]}>
              {render(b.text, b.kind)}
            </View>
          ),
        )}
      </View>
    );
  }
  if (render) {
    return (
      <View style={styles.marked}>
        {diffBlocks(lines, 1, Number.POSITIVE_INFINITY).map((b, i) =>
          b.kind === "fold" || !b.text.trim() ? null : (
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks are positional
            <View key={i} style={b.kind === "same" ? null : [styles.mark, band(b.kind)]}>
              {render(b.text, b.kind)}
            </View>
          ),
        )}
      </View>
    );
  }
  return (
    <View style={[styles.diff, styles.lines, { borderColor: colors.line }]}>
      {lines.map((l, i) => {
        const look = [prose ? words : styles.line, { color: l.kind === "del" ? colors.muted : colors.ink2 }];
        return (
          // The sign in a column of its own: a line that wraps goes on under its words, not under the sign. A screen
          // reader stops once on the line.
          // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
          <View key={i} style={[styles.edge, styles.row, band(l.kind)]} accessible>
            <RNText style={look}>{l.kind === "add" ? "+ " : l.kind === "del" ? "− " : "  "}</RNText>
            <RNText style={[look, styles.grow, l.kind === "del" && styles.removed]}>{l.text || " "}</RNText>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  diff: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  lines: { paddingVertical: 8 },
  line: { fontFamily: fonts.mono, fontSize: 13, lineHeight: 19 },
  // Every line and block 12 from the edge.
  edge: { paddingHorizontal: 12 },
  row: { flexDirection: "row" },
  grow: { flex: 1, minWidth: 0 },
  block: { paddingVertical: 8 },
  fold: { paddingVertical: 4, paddingHorizontal: 12 },
  marked: { gap: SPACE[2] },
  // Its words stay on the text's own edge: the band stands out by its padding.
  mark: {
    marginHorizontal: -SPACE[2],
    paddingHorizontal: SPACE[2],
    paddingVertical: SPACE[1],
    borderRadius: SPACE[2],
  },
  removed: { textDecorationLine: "line-through" },
});
