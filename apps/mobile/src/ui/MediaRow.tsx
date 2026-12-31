import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { MEDIA_ROW, type MediaRowSize, mediaRowAxis } from "./media-row";
import { Disclosure } from "./RowMarks";
import { Text, type TextTone, textLineOf } from "./Text";
import { useRowType } from "./text-scale";
import { rowLines, weights } from "./type-scale";

export interface MediaRowProps {
  /** The face, `MEDIA_ROW[size].face` square: an agent, a person, a maker's tile. */
  face: ReactNode;
  name: string;
  /** What it is, muted, after the name on its line (a role, "#129 · há 6 min"). */
  meta?: string;
  /** The name on one line, cut at its end (two at the largest letters), with `meta` whole after it. */
  cut?: boolean;
  /** At the end of the name's line: a time, a count, an icon's control. A labelled action goes under, never beside. */
  end?: ReactNode;
  /** It opens a screen: a › at the end of the name's line, at any size of letters. */
  chevron?: boolean;
  /** Under the name's line, at the row's full width, 8 apart; `dense`: 4, for lines of small text. */
  children?: ReactNode;
  dense?: boolean;
  /** `card` (face 32) in a card's head, `row` (face 24) in a list. */
  size?: MediaRowSize;
  /** A quieter name (a step done, or waiting on another): in this tone, at the text's own weight. */
  quiet?: TextTone;
}

/** A face, the name and what it is on one line, and the rest under them at full width (the web's MediaRow). */
export function MediaRow({
  face,
  name,
  meta,
  cut,
  end,
  chevron,
  children,
  size = "card",
  quiet,
  dense,
}: MediaRowProps) {
  const { face: side, gap } = MEDIA_ROW[size];
  const { fontScale, fullWidth } = useRowType();
  const axis = mediaRowAxis(side, textLineOf("subhead", fontScale));
  const role = meta ? (
    <Text variant="footnote" tone="muted">
      {` ${meta}`}
    </Text>
  ) : null;
  return (
    <View style={dense ? styles.dense : styles.row}>
      <View style={[styles.head, { gap }]}>
        <View style={{ width: side, height: side, marginTop: axis.face }}>{face}</View>
        {cut ? (
          <View style={[styles.words, styles.cut, { paddingTop: axis.words }]}>
            <Text variant="subhead" numberOfLines={rowLines(fontScale)} style={[styles.name, styles.shrinks]}>
              {name}
            </Text>
            {role}
          </View>
        ) : (
          <Text variant="subhead" style={[styles.words, { paddingTop: axis.words }]}>
            <Text variant="subhead" tone={quiet} style={quiet ? undefined : styles.name}>
              {name}
            </Text>
            {role}
          </Text>
        )}
        {end && !fullWidth ? <View style={[styles.end, { height: side + 2 * axis.face }]}>{end}</View> : null}
        {chevron ? (
          <View style={[styles.end, { height: side + 2 * axis.face }]}>
            <Disclosure />
          </View>
        ) : null}
      </View>
      {/* The largest letters leave the name no width beside it. */}
      {fullWidth ? end : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: MEDIA_ROW.under },
  dense: { gap: MEDIA_ROW.dense },
  head: { flexDirection: "row", alignItems: "flex-start" },
  // As tall as the face, or as the name's line where larger text makes that taller, what ends the line centred on both:
  // a taller control reaches as far above as below.
  end: { justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
  name: { fontWeight: weights.semibold },
  cut: { flexDirection: "row", alignItems: "baseline" },
  shrinks: { flexShrink: 1 },
});
