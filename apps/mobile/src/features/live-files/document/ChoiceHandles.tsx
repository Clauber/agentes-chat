import { type RefObject, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type HostInstance, StyleSheet, View } from "react-native";
import { GestureDetector, type PanGesture } from "react-native-gesture-handler";
import { EdgeGrip, useTheme } from "@/ui";
import type { Caret } from "../shared/words";
import { choosable, type Part, type Side } from "./choice";
import { type TextSize, WordsBefore, wordsStyle } from "./DocWords";
import { blockRuns } from "./logic";
import { caretIn, gripAt } from "./page";
import { type BlockPlace, boxIn, type Places } from "./places";

/** Where one end of what is chosen stands, in the points of what the blocks stand in. */
interface End {
  /** Where its line starts. */
  x: number;
  top: number;
  /** The line's. None for what is taken whole, whose corner it is. */
  height: number;
  /** The letters of that line before it, which say how far along it stands. */
  before: Caret;
  /** Where a finger that has its handle is. */
  grip: { x: number; y: number };
}

const NONE: Caret = { start: 0, end: 0 };

function endOf({ block, start, end }: Part, side: Side, place: BlockPlace, area: HostInstance | null): End | null {
  const box = boxIn(place.spot.current, area);
  if (!box) return null;
  const words = choosable(block);
  const last = side === "to";
  if (words === null) {
    const x = last ? box.x + box.width : box.x;
    const top = last ? box.y + box.height : box.y;
    // Within it, whatever stands right over it or under it.
    return { x, top, height: 0, before: NONE, grip: { x, y: last ? top - 1 : top + 1 } };
  }
  const at = last ? end : start;
  const lines = place.lines.current;
  const stands = caretIn(words, lines, at, last);
  const grip = gripAt(words, lines, at, last);
  if (!stands || !grip) return null;
  const { line, from, to } = stands;
  return {
    x: box.x + line.x,
    top: box.y + line.y,
    height: line.height,
    before: { start: from, end: to },
    grip: { x: box.x + grip.x, y: box.y + grip.y },
  };
}

const sameEnd = (a: End, b: End) =>
  a.x === b.x &&
  a.top === b.top &&
  a.height === b.height &&
  a.before.start === b.before.start &&
  a.before.end === b.before.end;

/**
 * The round handles at both ends of what is chosen in a document (ADR 0339), in ink as what is chosen itself. Each
 * stands after an unseen copy of its line's words up to it, so the layout says where it is, along with them. They are
 * placed among the blocks and over them: a finger on one is heard by nothing under it.
 */
export function ChoiceHandles({
  parts,
  places,
  area,
  text,
  gestures,
  grips,
  onStand,
}: {
  parts: readonly Part[];
  places: Places;
  area: RefObject<HostInstance | null>;
  text: TextSize;
  gestures: Record<Side, PanGesture>;
  /** Told where the finger that takes each of them is. */
  grips: RefObject<Record<Side, End["grip"] | null>>;
  /** They came, and that was told. */
  onStand: () => void;
}) {
  // A block that is drawn elsewhere, or anew, may have an end of it.
  useSyncExternalStore(places.subscribe, places.version, places.version);
  useEffect(onStand, [onStand]);
  const first = parts[0];
  const last = parts.at(-1);
  const handle = (side: Side, part: Part | undefined) =>
    part ? (
      <Handle
        key={side}
        side={side}
        part={part}
        place={places.get(part.block.id ?? "")}
        area={area}
        text={text}
        gesture={gestures[side]}
        grips={grips}
      />
    ) : null;
  return (
    <>
      {handle("from", first)}
      {handle("to", last)}
    </>
  );
}

function Handle({
  side,
  part,
  place,
  area,
  text,
  gesture,
  grips,
}: {
  side: Side;
  part: Part;
  place: BlockPlace | undefined;
  area: RefObject<HostInstance | null>;
  text: TextSize;
  gesture: PanGesture;
  grips: RefObject<Record<Side, End["grip"] | null>>;
}) {
  const { colors: c } = useTheme();
  const [end, setEnd] = useState<End | null>(null);
  // Measured once what it stands among is laid out, and drawn there before any of it is on the screen.
  useLayoutEffect(() => {
    const next = place ? endOf(part, side, place, area.current) : null;
    grips.current[side] = next?.grip ?? null;
    setEnd((was) => (was && next && sameEnd(was, next) ? was : next));
  });
  const { block } = part;
  const words = useMemo(() => wordsStyle(block, c, text), [block, c, text]);
  if (!end) return null;
  const { x, top, height, before } = end;
  const last = side === "to";
  const tall = Math.max(height, LEAST);
  const ink = { backgroundColor: c.ink };
  return (
    <View
      pointerEvents="box-none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      // As large as what a finger reaches: Android hears none past a view's own box.
      style={[
        styles.row,
        last
          ? { left: x - IN, paddingLeft: IN, top: top + height - tall }
          : { left: x - OUT, paddingLeft: OUT, top: top - PAST },
      ]}
    >
      {before.end > before.start ? (
        <View pointerEvents="none">
          <WordsBefore runs={blockRuns(block)} to={before} words={words} />
        </View>
      ) : null}
      <GestureDetector gesture={gesture}>
        <View
          testID={`choice-${side}`}
          collapsable={false}
          style={[styles.reach, { height: tall + PAST, marginLeft: last ? -IN : -OUT }]}
        >
          <EdgeGrip />
          <View
            style={[
              styles.knob,
              ink,
              { borderColor: c.bg },
              height > 0
                ? last
                  ? { left: IN + BAR / 2 - KNOB / 2, top: tall - RIM }
                  : { left: OUT - BAR / 2 - KNOB / 2, top: PAST - KNOB + RIM }
                : last
                  ? { left: IN - KNOB / 2, top: tall - KNOB / 2 }
                  : { left: OUT - KNOB / 2, top: PAST - KNOB / 2 },
            ]}
          />
          {height > 0 ? (
            // Over the knob's rim, which it goes into.
            <View
              style={[
                styles.bar,
                ink,
                { height: height + RIM },
                last ? { left: IN, top: tall - height } : { left: OUT - BAR, top: PAST - RIM },
              ]}
            />
          ) : null}
        </View>
      </GestureDetector>
    </View>
  );
}

/** How far a finger reaches an end: away from what is chosen, over it, and past its line. */
const OUT = 34;
const IN = 10;
const PAST = 28;
/** The least of the line itself, or of what is taken whole. */
const LEAST = 20;
const BAR = 2;
/** The round part, with the rim of the page's ground around it. */
const RIM = 2;
const KNOB = 11 + RIM * 2;

const styles = StyleSheet.create({
  row: { position: "absolute", flexDirection: "row" },
  reach: { width: OUT + IN },
  bar: { position: "absolute", width: BAR },
  knob: { position: "absolute", width: KNOB, height: KNOB, borderRadius: KNOB / 2, borderWidth: RIM },
});
