import { colName } from "@agenteschat/live/spreadsheet";
import { memo, type ReactNode } from "react";
import { StyleSheet, type TextStyle, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useTheme } from "@/ui";
import { crisp, HAIR } from "../shared/crisp";
import { HOLDER } from "../shared/holder";
import { frozenSize, HEADER_H } from "./grid-view";
import type { GridLayout } from "./model";
import type { SheetCamera } from "./sheet-camera";

/*
 * The column letters over a sheet and the row numbers beside it, on the page's own color: they move with their columns
 * and rows and stretch with them in a pinch, each keeping its own size.
 */

const LINE = 16;

interface Range {
  from: number;
  to: number;
}

const listed = ({ from, to }: Range) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

export const Letters = memo(function Letters({
  camera,
  layout,
  k,
  from,
  to,
  chosen,
  chosenTo,
}: {
  camera: SheetCamera;
  layout: GridLayout;
  k: number;
  /** The scrolling columns drawn. */
  from: number;
  to: number;
  /** The first and last chosen one, or -1. */
  chosen: number;
  chosenTo: number;
}) {
  const { colors: c } = useTheme();
  const { x, s, axes, shift, shifted } = camera;
  const goes = useAnimatedStyle(() => {
    const zoom = s.get();
    const a = axes.get();
    return {
      transform: [
        { translateX: crisp(a.headerW + (frozenSize(a).w - x.get()) * zoom) },
        { scaleX: zoom / k },
        { translateX: crisp(shifted.get().x * k) },
      ],
    };
  }, [x, s, axes, shifted, k]);
  const stays = useAnimatedStyle(
    () => ({ transform: [{ translateX: axes.get().headerW }, { scaleX: s.get() / k }] }),
    [s, axes, k],
  );
  const keeps = useAnimatedStyle((): TextStyle => ({ transform: [{ scaleX: k / s.get() }] }), [s, k]);
  const label = (col: number) => {
    const left = (layout.colStarts[col] ?? 0) * k;
    const width = (layout.colStarts[col + 1] ?? 0) * k - left;
    const on = col >= chosen && col <= chosenTo;
    if (width <= 0) return null;
    return (
      <Animated.Text
        key={col}
        allowFontScaling={false}
        numberOfLines={1}
        ellipsizeMode="clip"
        style={[styles.label, styles.letter, { left, width, color: on ? c.ink : c.label3 }, on && styles.on, keeps]}
      >
        {colName(col)}
      </Animated.Text>
    );
  };
  const kept = (layout.colStarts[layout.frozenCols] ?? 0) * k;
  return (
    <View style={[styles.letters, { backgroundColor: c.bg }]}>
      <Animated.View style={[HOLDER, goes]}>
        <View style={[HOLDER, { left: -crisp(shift.x * k) }]}>{listed({ from, to }).map(label)}</View>
      </Animated.View>
      {layout.frozenCols > 0 ? (
        <Animated.View style={[HOLDER, stays]}>
          <Ground color={c.bg} width={kept} height={HEADER_H} />
          {listed({ from: 0, to: layout.frozenCols - 1 }).map(label)}
        </Animated.View>
      ) : null}
      <View style={[styles.under, { backgroundColor: c.separator }]} />
    </View>
  );
});

export const Numbers = memo(function Numbers({
  camera,
  layout,
  headerW,
  k,
  from,
  to,
  chosen,
  chosenTo,
}: {
  camera: SheetCamera;
  layout: GridLayout;
  headerW: number;
  k: number;
  from: number;
  to: number;
  chosen: number;
  chosenTo: number;
}) {
  const { colors: c } = useTheme();
  const { y, s, axes, shift, shifted } = camera;
  const goes = useAnimatedStyle(() => {
    const zoom = s.get();
    return {
      transform: [
        { translateY: crisp(HEADER_H + Math.min(0, frozenSize(axes.get()).h - y.get()) * zoom) },
        { scaleY: zoom / k },
        { translateY: crisp(shifted.get().y * k) },
      ],
    };
  }, [y, s, axes, shifted, k]);
  const stays = useAnimatedStyle(() => ({ transform: [{ translateY: HEADER_H }, { scaleY: s.get() / k }] }), [s, k]);
  const keeps = useAnimatedStyle((): TextStyle => ({ transform: [{ scaleY: k / s.get() }] }), [s, k]);
  const row = (at: number): ReactNode => {
    const top = (layout.rowStarts[at] ?? 0) * k;
    const end = (layout.rowStarts[at + 1] ?? 0) * k;
    const height = end - top;
    const on = at >= chosen && at <= chosenTo;
    if (height <= 0) return null;
    return [
      <View
        key={`l${at}`}
        style={[styles.line, { top: crisp(end) - HAIR, width: headerW, backgroundColor: c.separator }]}
      />,
      <Animated.Text
        key={at}
        allowFontScaling={false}
        numberOfLines={1}
        ellipsizeMode="clip"
        style={[
          styles.label,
          { top: top + (height - LINE) / 2, width: headerW, color: on ? c.ink : c.label3 },
          on && styles.on,
          keeps,
        ]}
      >
        {String(at + 1)}
      </Animated.Text>,
    ];
  };
  const side = (rows: Range) => {
    const top = crisp((layout.rowStarts[rows.from] ?? 0) * k);
    const height = crisp((layout.rowStarts[rows.to + 1] ?? 0) * k) - top;
    return <View style={[styles.side, { left: headerW - HAIR, top, height, backgroundColor: c.separator }]} />;
  };
  const kept = { from: 0, to: layout.frozenRows - 1 };
  return (
    <>
      <View style={[styles.numbers, { width: headerW, backgroundColor: c.bg }]} />
      <Animated.View style={[HOLDER, goes]}>
        <View style={[HOLDER, { top: -crisp(shift.y * k) }]}>
          {listed({ from, to }).map(row)}
          {side({ from, to })}
        </View>
      </Animated.View>
      {layout.frozenRows > 0 ? (
        <Animated.View style={[HOLDER, stays]}>
          <Ground color={c.bg} width={headerW} height={(layout.rowStarts[layout.frozenRows] ?? 0) * k} />
          {listed(kept).map(row)}
          {side(kept)}
        </Animated.View>
      ) : null}
    </>
  );
});

/** What stays covers what passes under it. */
const Ground = ({ color, width, height }: { color: string; width: number; height: number }) => (
  <View style={[styles.ground, { width, height, backgroundColor: color }]} />
);

const styles = StyleSheet.create({
  ground: { position: "absolute", left: 0, top: 0 },
  letters: { position: "absolute", left: 0, right: 0, top: 0, height: HEADER_H },
  under: { position: "absolute", left: 0, right: 0, bottom: 0, height: HAIR },
  numbers: { position: "absolute", left: 0, top: 0, bottom: 0 },
  line: { position: "absolute", left: 0, height: HAIR },
  side: { position: "absolute", width: HAIR },
  label: {
    position: "absolute",
    fontSize: 12,
    lineHeight: LINE,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
    includeFontPadding: false,
  },
  letter: { top: (HEADER_H - LINE) / 2 },
  on: { fontWeight: "600" },
});
