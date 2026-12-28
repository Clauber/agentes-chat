import { type CellTheme, cellFill, cellInk, cellLine } from "@agenteschat/live/spreadsheet";
import { memo } from "react";
import { Text as RNText, StyleSheet, View } from "react-native";
import { crisp, HAIR } from "../shared/crisp";
import { blocksOf, COL_BLOCK, type GridBox, ROW_BLOCK } from "./grid-view";
import type { GridCellView, GridLayout, GridSource } from "./model";

/*
 * The cells of a sheet on the phone (ADR 0339): its lines, and over them the words and looks of the cells on screen, a
 * small block of them at a time, so a finger that moves the sheet only ever draws the block that comes. Everything
 * stands at its place in the grid laid out at the zoom `k`; the part of the grid that holds it is moved and scaled.
 */

/** Words keep this far from their cell's sides, a narrow one's less. */
const SIDE = 10;
const sideOf = (width: number) => Math.min(SIDE, width * 0.12);
/** And this far from the top or the bottom of a cell taller than them. */
const OVER = 11;
/** A line of words against their size. */
const LEADING = 1.3;
const lineOf = (v: GridCellView, k: number) => Math.round(v.size * LEADING * k);

/** The lines go on past the words, in blocks of these: they cost little, and a fast finger never outruns the sheet. */
const LINE_ROWS = 32;
const LINE_COLS = 8;
function wider(from: number, to: number, size: number, min: number, max: number) {
  return {
    from: Math.max(min, Math.floor((from - size / 4) / size) * size),
    to: Math.min(max, (Math.floor((to + size / 4) / size) + 1) * size - 1),
  };
}

/** The rows and columns whose lines are drawn around the cells of `box`, within the part of the sheet that holds them. */
export function linedBox(box: GridBox, part: GridBox): GridBox {
  const rows = wider(box.r1, box.r2, LINE_ROWS, part.r1, part.r2);
  const cols = wider(box.c1, box.c2, LINE_COLS, part.c1, part.c2);
  return { r1: rows.from, r2: rows.to, c1: cols.from, c2: cols.to };
}

/** A block of cells as laid out at `k`: from the line before it to its own last one. */
export function laidBox(layout: GridLayout, box: GridBox, k: number) {
  const left = crisp((layout.colStarts[box.c1] ?? 0) * k);
  const top = crisp((layout.rowStarts[box.r1] ?? 0) * k);
  return {
    left,
    top,
    width: crisp((layout.colStarts[box.c2 + 1] ?? 0) * k) - left,
    height: crisp((layout.rowStarts[box.r2 + 1] ?? 0) * k) - top,
  };
}

/** One of the grid's parts: its lines, what reaches into it from outside, and its cells. */
export const Part = memo(function Part({
  source,
  box,
  lined,
  k,
  theme,
  line,
}: {
  source: GridSource;
  /** The cells drawn. */
  box: GridBox;
  lined: GridBox;
  k: number;
  theme: CellTheme;
  line: string;
}) {
  return (
    <>
      <Lines layout={source.layout} r1={lined.r1} r2={lined.r2} c1={lined.c1} c2={lined.c2} k={k} color={line} />
      <Drawn views={source.reaching(box)} layout={source.layout} k={k} theme={theme} />
      {blocksOf(box.r1, box.r2, ROW_BLOCK).map((r) =>
        blocksOf(box.c1, box.c2, COL_BLOCK).map((c) => (
          <Block
            key={`${r.from}:${c.from}`}
            source={source}
            r1={r.from}
            r2={r.to}
            c1={c.from}
            c2={c.to}
            k={k}
            theme={theme}
          />
        )),
      )}
    </>
  );
});

/** Each row's line under it and each column's after it, within their own cell: a fill covers its own. */
const Lines = memo(function Lines({
  layout,
  r1,
  r2,
  c1,
  c2,
  k,
  color,
}: GridBox & { layout: GridLayout; k: number; color: string }) {
  const { left, top, width, height } = laidBox(layout, { r1, r2, c1, c2 }, k);
  const lines = [];
  for (let r = r1; r <= r2; r++) {
    const end = layout.rowStarts[r + 1] ?? 0;
    if (end <= (layout.rowStarts[r] ?? 0)) continue;
    const at = { left, width, top: crisp(end * k) - HAIR, height: HAIR, backgroundColor: color };
    lines.push(<View key={`r${r}`} style={[styles.at, at]} />);
  }
  for (let c = c1; c <= c2; c++) {
    const end = layout.colStarts[c + 1] ?? 0;
    if (end <= (layout.colStarts[c] ?? 0)) continue;
    const at = { top, height, left: crisp(end * k) - HAIR, width: HAIR, backgroundColor: color };
    lines.push(<View key={`c${c}`} style={[styles.at, at]} />);
  }
  return <>{lines}</>;
});

const Block = memo(function Block({
  source,
  r1,
  r2,
  c1,
  c2,
  k,
  theme,
}: GridBox & { source: GridSource; k: number; theme: CellTheme }) {
  return <Drawn views={source.cells({ r1, r2, c1, c2 })} layout={source.layout} k={k} theme={theme} />;
});

function Drawn({
  views,
  layout,
  k,
  theme,
}: {
  views: GridCellView[];
  layout: GridLayout;
  k: number;
  theme: CellTheme;
}) {
  return views.map((v) => {
    const at = laidBox(layout, { r1: v.r, c1: v.c, r2: v.r + v.rows - 1, c2: v.c + v.cols - 1 }, k);
    return <Cell key={`${v.r}:${v.c}`} view={v} look={lookOf(v)} k={k} theme={theme} {...at} />;
  });
}

/** What makes a cell look different: it is drawn again only when one of these changed. */
const lookOf = (v: GridCellView) =>
  [
    v.text,
    v.align,
    v.valign,
    v.color,
    v.bg,
    v.bold,
    v.italic,
    v.underline,
    v.strike,
    v.wrap,
    v.size,
    v.spill,
    v.number,
    v.error?.code,
    v.borders ? JSON.stringify(v.borders) : "",
  ].join("|");

interface CellProps {
  view: GridCellView;
  look: string;
  k: number;
  theme: CellTheme;
  left: number;
  top: number;
  width: number;
  height: number;
}

const Cell = memo(
  function Cell({ view: v, k, theme, left, top, width, height }: CellProps) {
    const at = { left, top, width, height };
    const merged = v.rows > 1 || v.cols > 1;
    // A merged block with no fill of its own still covers the lines inside it, not the ones around it.
    const ground = v.bg ? cellFill(v.bg, theme) : merged ? theme.cell : undefined;
    return (
      <>
        {ground || v.borders ? (
          <View
            style={[
              styles.at,
              at,
              !v.bg && merged ? { width: width - HAIR, height: height - HAIR } : null,
              { backgroundColor: ground },
              edgesOf(v, k, theme),
            ]}
          />
        ) : null}
        {v.text === "" ? null : v.wrap ? (
          <View style={[styles.at, styles.cut, at, wrapped(v, k, width, height)]}>
            <RNText allowFontScaling={false} style={wordsOf(v, k, theme)}>
              {v.text}
            </RNText>
          </View>
        ) : (
          <Line view={v} k={k} theme={theme} {...at} />
        )}
      </>
    );
  },
  (a, b) =>
    a.look === b.look &&
    a.k === b.k &&
    a.theme === b.theme &&
    a.left === b.left &&
    a.top === b.top &&
    a.width === b.width &&
    a.height === b.height,
);

/** A cell's words on their one line, over the empty cells beside it as far as they reach. */
function Line({ view: v, k, theme, left, top, width, height }: Omit<CellProps, "look">) {
  const line = lineOf(v, k);
  const free = height - line;
  const air = Math.min(OVER * k, free / 2);
  const down = crisp(v.valign === "b" ? free - air : v.valign === "t" ? air : free / 2);
  const side = sideOf(width);
  // Over the lines of the cells it runs into, it stands on the sheet's own color, as tall as its row.
  const place =
    v.spill > 0
      ? {
          top,
          height: height - HAIR,
          paddingTop: Math.max(0, down),
          maxWidth: width + v.spill * k - HAIR,
          backgroundColor: v.bg ? undefined : theme.cell,
        }
      : { top: top + down, height: line, width };
  const shrinks = v.number === true && v.text.length * v.size * k * WIDEST_FIGURE > width - side * 2;
  return (
    <RNText
      allowFontScaling={false}
      numberOfLines={1}
      adjustsFontSizeToFit={shrinks}
      minimumFontScale={shrinks ? LEAST_FIGURE : undefined}
      style={[styles.at, styles.words, wordsOf(v, k, theme), { left, paddingHorizontal: side }, place]}
    >
      {v.text}
    </RNText>
  );
}

/** A figure's width against its size, at the most: a number that may not fit its cell is drawn smaller to. */
const WIDEST_FIGURE = 0.62;
/** Smaller than this it ends in "…" instead: cut at its head, it would read as another number. */
const LEAST_FIGURE = 0.7;

/** Words that go on in more lines: one alone stands level with its neighbours'. */
const wrapped = (v: GridCellView, k: number, width: number, height: number) => ({
  paddingHorizontal: sideOf(width),
  paddingVertical: Math.max(0, Math.min(OVER * k, (height - lineOf(v, k)) / 2)),
  justifyContent:
    v.valign === "t" ? ("flex-start" as const) : v.valign === "m" ? ("center" as const) : ("flex-end" as const),
});

const wordsOf = (v: GridCellView, k: number, theme: CellTheme) => ({
  fontSize: v.size * k,
  lineHeight: lineOf(v, k),
  color: cellInk({ color: v.color, fill: v.bg, error: v.error !== undefined }, theme),
  textAlign: v.align === "r" ? ("right" as const) : v.align === "c" ? ("center" as const) : ("left" as const),
  fontVariant: ["tabular-nums" as const],
  includeFontPadding: false,
  ...(v.bold ? { fontWeight: "600" as const } : null),
  ...(v.italic ? { fontStyle: "italic" as const } : null),
  ...(v.underline || v.strike
    ? {
        textDecorationLine:
          v.underline && v.strike
            ? ("underline line-through" as const)
            : v.underline
              ? ("underline" as const)
              : ("line-through" as const),
      }
    : null),
});

function edgesOf({ borders }: GridCellView, k: number, theme: CellTheme) {
  if (!borders) return null;
  const { t, r, b, l } = borders;
  return [
    t && { borderTopWidth: t.w * k, borderTopColor: cellLine(t.c, theme) },
    r && { borderRightWidth: r.w * k, borderRightColor: cellLine(r.c, theme) },
    b && { borderBottomWidth: b.w * k, borderBottomColor: cellLine(b.c, theme) },
    l && { borderLeftWidth: l.w * k, borderLeftColor: cellLine(l.c, theme) },
  ];
}

const styles = StyleSheet.create({
  at: { position: "absolute" },
  cut: { overflow: "hidden" },
  words: { textAlignVertical: "top" },
});
