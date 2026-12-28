import type { DocBlock, DocRun } from "@agenteschat/live/document";
import { memo, type ReactNode, type RefObject, useMemo } from "react";
import {
  type HostInstance,
  Text as RNText,
  type StyleProp,
  StyleSheet,
  type TextStyle,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { serverUrl } from "@/lib/server";
import { type AppColors, RADIUS, Text, useTextScale, useTheme } from "@/ui";
import { router } from "@/ui/navigation";
import { withAlpha } from "@/ui/palette";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { CONTENT_MAX_SCALE, scaleMetrics, type Weight, weightOn, weights } from "@/ui/type-scale";
import { LinkWords } from "../../chat/LinkWords";
import { ownLinkHref } from "../../links/app-links";
import { openLink } from "../../links/open-link";
import { MONO } from "../../shared/parts";
import type { Caret } from "../shared/words";
import { itemOf } from "./logic";
import { CHOSEN, chosenGround, emptyDrop, fieldRise, wordInk, wordsLook } from "./page";
import { runsSlice } from "./text";

/**
 * A document's words on the phone (ADR 0200, ADR 0339): their size and colour, their marks, and the box around them (a
 * list item's mark, a quote's card). What is read and the field it turns into are drawn by the same three, so nothing
 * moves when a finger takes a block to write in it.
 */

/** How large this phone's words are: the app's own text size, and the system's as far as a page follows it. */
export interface TextSize {
  app: number;
  system: number;
}

export function useDocTextSize(): TextSize {
  const app = useTextScale();
  const system = Math.min(useWindowDimensions().fontScale, CONTENT_MAX_SCALE);
  return useMemo(() => ({ app, system }), [app, system]);
}

export interface WordsStyle {
  style: TextStyle;
  /** The words' size before the system's text size, which their marks go by. */
  size: number;
  /** Their size on screen. */
  drawn: number;
  /** How tall one line of them is on screen. */
  line: number;
  /** How far up a field goes for its words to stand where these do (`fieldRise`). */
  rise: number;
  /** How far down an empty one goes for its first letter to (`emptyDrop`). */
  drop: number;
  /** A bold run's weight among them. */
  strong: Weight;
  /** What they stand on. */
  ground: string;
}

const REGULAR_STRONG = weightOn(os, weights.semibold);

/** A block's words as they are drawn, read and written alike. */
export function wordsStyle(block: DocBlock, c: AppColors, { app, system }: TextSize): WordsStyle {
  const look = wordsLook(block);
  const size = scaleMetrics(look.fontSize, look.lineHeight, app);
  const code = block.type === "code_block";
  const heading = block.type === "heading";
  const align = heading ? block.align : itemOf(block)?.align;
  return {
    style: {
      ...size,
      fontWeight: weightOn(os, look.fontWeight),
      color: heading ? c.ink : c.ink2,
      ...(code ? { fontFamily: MONO } : null),
      ...(align && align !== "left" ? { textAlign: align } : null),
      ...(os === "android" ? { includeFontPadding: false } : null),
    },
    size: size.fontSize,
    drawn: size.fontSize * system,
    line: size.lineHeight * system,
    rise: fieldRise(size, os, code) * system,
    drop: emptyDrop(size, os, code) * system,
    strong: heading ? weights.bold : REGULAR_STRONG,
    ground: code || block.type === "blockquote" ? c.raised : c.bg,
  };
}

/** A run as it is drawn. `held`: a link is being put on it. `chosen`: it is in what the person chose. */
export type DrawnRun = DocRun & { held?: boolean; chosen?: boolean };

/** The runs with the letters between two places drawn as held, or as chosen. */
export const runsWith = (runs: readonly DocRun[], { start, end }: Caret, as: "held" | "chosen"): DrawnRun[] => [
  ...runsSlice(runs, 0, start),
  ...runsSlice(runs, start, end).map((run) => ({ ...run, [as]: true })),
  ...runsSlice(runs, end, Infinity),
];

/** The light over what is chosen whole: what isn't words, and the block one is still writing in. */
export function Chosen({ style }: { style?: StyleProp<ViewStyle> }) {
  const { colors: c } = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(c.ink, CHOSEN) }, style]}
    />
  );
}

/** What a run's marks change of the words around it. */
function markStyle(run: DrawnRun, size: number, strong: Weight, ground: string, written: boolean, c: AppColors) {
  const lines = [(run.underline || run.link) && "underline", run.strike && "line-through"].filter(Boolean).join(" ");
  const ink = wordInk(run, ground);
  // One colour, not one over another: a text draws a single ground behind its letters.
  const behind = run.chosen
    ? chosenGround(run.highlight, ground, c.ink)
    : run.held
      ? c.tonal
      : (run.highlight ?? (run.code ? c.plate : null));
  const style: TextStyle = {
    ...(run.weight ? { fontWeight: run.weight as TextStyle["fontWeight"] } : run.bold ? { fontWeight: strong } : null),
    ...(run.italic ? { fontStyle: "italic" } : null),
    ...(lines ? { textDecorationLine: lines as TextStyle["textDecorationLine"] } : null),
    ...(run.link ? { textDecorationColor: c.faint } : null),
    ...(run.code ? { fontFamily: MONO, fontSize: Math.round((size * 15) / 17) } : null),
    ...(behind ? { backgroundColor: behind } : null),
    ...(ink ? { color: ink } : null),
    ...(run.tracking ? { letterSpacing: (run.tracking / 1000) * size } : null),
    // Drawn so by the system, which then tells a field's words in capitals too: only what is read is.
    ...(run.caps && !written ? { textTransform: "uppercase" } : null),
  };
  return Object.keys(style).length > 0 ? style : null;
}

/** Opens a link of a document: a page of this server in the app, any other in the system's own browser over it. */
function follow(href: string) {
  const own = ownLinkHref(href, serverUrl());
  if (own) router.push(own as never);
  else openLink(href);
}

/** Words with their marks, inside a text or a field. Read, a link opens; in a field nothing answers but the field. */
export const Runs = memo(function Runs({
  runs,
  size = 17,
  strong = REGULAR_STRONG,
  ground,
  written = false,
}: {
  runs: readonly DrawnRun[];
  size?: number;
  strong?: Weight;
  ground?: string;
  written?: boolean;
}) {
  const { colors: c } = useTheme();
  return (
    <>
      {runs.map((run, i) => {
        const style = markStyle(run, size, strong, ground ?? c.bg, written, c);
        const { link } = run;
        if (link && !written)
          return (
            <LinkWords
              // biome-ignore lint/suspicious/noArrayIndexKey: runs have no ids of their own; their place is their key
              key={i}
              onPress={() => follow(link)}
              style={style}
            >
              {run.text}
            </LinkWords>
          );
        return style ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: runs have no ids of their own; their place is their key
          <RNText key={i} style={style}>
            {run.text}
          </RNText>
        ) : (
          run.text
        );
      })}
    </>
  );
});

/** The same words drawn again and unseen, from a line's start up to a place in it: what comes after them is there. */
export function WordsBefore({ runs, to, words }: { runs: readonly DocRun[]; to: Caret; words: WordsStyle }) {
  return (
    <Text
      numberOfLines={1}
      ellipsizeMode="clip"
      maxFontSizeMultiplier={CONTENT_MAX_SCALE}
      style={[words.style, styles.unseen]}
    >
      <Runs
        // A space at its end takes its room only as one that doesn't break.
        runs={runsSlice(runs, to.start, to.end).map((run) => ({ ...run, text: run.text.replace(/\s/g, "\u00a0") }))}
        size={words.size}
        strong={words.strong}
        ground={words.ground}
      />
    </Text>
  );
}

/** How far in each level of a list stands: an item's mark comes under its parent's words. */
const LEVEL = 22;
/** The room its mark takes: a dot or a number of one figure. */
const MARK = 22;
const DOT = 5;

/**
 * The box a block's words stand in, the same whether they are read or written: an item's mark and how far in it
 * stands, a quote's and code's card. A block that changes of style while one writes in it keeps its field.
 */
export function WordsBox({
  block,
  number,
  line,
  box,
  chosen = false,
  children,
}: {
  block: DocBlock;
  /** Its number in a numbered list. */
  number?: number | undefined;
  line: number;
  box?: RefObject<HostInstance | null>;
  /** All of it is, whatever stands in it. */
  chosen?: boolean;
  children: ReactNode;
}) {
  const { colors: c } = useTheme();
  const item = itemOf(block);
  const card = block.type === "blockquote" || block.type === "code_block";
  return (
    <View
      ref={box}
      collapsable={false}
      style={[styles.box, card ? [styles.card, { backgroundColor: c.raised }] : null]}
    >
      {item?.level ? <View style={{ width: item.level * LEVEL }} /> : null}
      {item?.list ? <ItemMark number={item.list === "ordered" ? (number ?? 1) : null} line={line} /> : null}
      <View collapsable={false} style={styles.words}>
        {children}
      </View>
      {chosen ? <Chosen style={card ? null : styles.bare} /> : null}
    </View>
  );
}

/** A list item's mark, on its words' first line. */
function ItemMark({ number, line }: { number: number | null; line: number }) {
  const { colors: c } = useTheme();
  const k = useTextScale();
  if (number === null)
    return (
      <View style={[styles.mark, { height: line }]}>
        <View style={[styles.dot, { backgroundColor: c.faint }]} />
      </View>
    );
  return (
    <View style={[styles.mark, { height: line }]}>
      <Text
        tone="muted"
        maxFontSizeMultiplier={CONTENT_MAX_SCALE}
        style={[styles.number, scaleMetrics(17, 26, k)]}
      >{`${number}.`}</Text>
      <View style={styles.after} />
    </View>
  );
}

/** How wide a block's words may be, on a page `width` wide. */
export function wordsWidth(block: DocBlock, width: number): number {
  const item = itemOf(block);
  const card = block.type === "blockquote" || block.type === "code_block" ? SPACE[4] * 2 : 0;
  return width - card - (item?.level ?? 0) * LEVEL - (item?.list ? MARK : 0);
}

const styles = StyleSheet.create({
  box: { flexDirection: "row" },
  card: {
    borderRadius: RADIUS.section,
    borderCurve: "continuous",
    overflow: "hidden",
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[3],
  },
  words: { flex: 1, minWidth: 0 },
  bare: { borderRadius: RADIUS.sm },
  unseen: { opacity: 0 },
  mark: { flexDirection: "row", alignItems: "center", minWidth: MARK },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2, position: "absolute", left: 6 },
  number: { minWidth: 15, textAlign: "right", fontVariant: ["tabular-nums"] },
  after: { width: 7 },
});
