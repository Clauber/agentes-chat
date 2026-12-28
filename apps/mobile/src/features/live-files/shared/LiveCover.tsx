import { type CanvasPreview, type CanvasPreviewShape, strokePath } from "@agenteschat/live/canvas";
import { richText } from "@agenteschat/live/rich";
import {
  type ElementView,
  SLIDE_H,
  SLIDE_W,
  type SlideBackground,
  shapeFill,
  type ThemeId,
  textLook,
  themeOf,
} from "@agenteschat/live/slides";
import { Image } from "expo-image";
import { memo } from "react";
import { Text as RNText, StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, G, Line, Path, Pattern, Rect } from "react-native-svg";
import { inkOn, paperOf } from "../canvas/board";

/**
 * A live file drawn small (ADR 0196 §7), from the preview its card carries (never the whole document): a
 * presentation's slide, a canvas's shapes as a map. A file's small page (`FilePreview`) and the uploaded decks' list
 * draw with these; nothing here opens the file.
 */

/** An element as a sketch draws it: a live slide's, or an uploaded deck's (no id, its picture by media name). */
export type SketchElement = Omit<ElementView, "id" | "z"> & { id?: string };

/** A slide as a sketch draws it. */
export interface SketchSlide {
  bg?: SlideBackground;
  elements: readonly SketchElement[];
}

/** A picture's address and the session's headers (a live file's pictures are the file's, ADR 0196 §8). */
export type SketchPicture = (ref: string) => { uri: string; headers?: Record<string, string> } | null;

/**
 * One slide drawn small, in slide units scaled to `width` (16:9): the theme's ground (or the slide's own), its texts
 * in the theme's look, its shapes, pictures, tables and charts as plain blocks. A sketch for covers and lists: the
 * presentation's own screen draws slides whole. `picture` turns an element's asset (or an uploaded deck's media name)
 * into an address; without one, pictures are quiet blocks. `bare`: from edge to edge of a box that has its own corners.
 */
export const SlideSketch = memo(function SlideSketch({
  theme: themeId,
  slide,
  width,
  picture,
  bare = false,
}: {
  theme: ThemeId | undefined;
  slide: SketchSlide | null;
  width: number;
  picture?: SketchPicture;
  bare?: boolean;
}) {
  const theme = themeOf(themeId);
  const k = width / SLIDE_W;
  const height = SLIDE_H * k;
  const bg = slide?.bg;
  const ground = typeof bg === "string" ? bg : theme.colors.bg;
  const bgPicture = bg && typeof bg === "object" ? picture?.(bg.asset) : null;
  return (
    <View
      style={[
        styles.slide,
        { width, height, backgroundColor: ground },
        !bare && [styles.sheet, { borderRadius: Math.max(2, 16 * k) }],
      ]}
      accessible={false}
      aria-hidden
    >
      {bgPicture ? (
        <Image
          source={bgPicture}
          cachePolicy="memory-disk"
          contentFit="cover"
          style={StyleSheet.absoluteFill}
          accessible={false}
        />
      ) : null}
      {(slide?.elements ?? []).map((el, i) => (
        <SketchPart
          // Elements of a deck read from a file have no ids: their place in the slide is theirs.
          key={el.id ?? i}
          el={el}
          k={k}
          theme={theme}
          picture={picture}
        />
      ))}
    </View>
  );
});

function SketchPart({
  el,
  k,
  theme,
  picture,
}: {
  el: SketchElement;
  k: number;
  theme: ReturnType<typeof themeOf>;
  picture: SketchPicture | undefined;
}) {
  const box = {
    left: el.x * k,
    top: el.y * k,
    width: Math.max(1, el.w * k),
    height: Math.max(1, el.h * k),
    ...(el.rot ? { transform: [{ rotate: `${el.rot}deg` }] } : {}),
  };
  const opacity = el.style?.opacity;
  if (el.type === "image") {
    const source = el.asset ? picture?.(el.asset) : null;
    return (
      <View style={[styles.abs, box, { backgroundColor: theme.colors.surface, borderRadius: 4 * k }]}>
        {source ? (
          <Image
            source={source}
            cachePolicy="memory-disk"
            contentFit={el.fit ?? "cover"}
            style={[StyleSheet.absoluteFill, { borderRadius: 4 * k }]}
            accessible={false}
          />
        ) : null}
      </View>
    );
  }
  if (el.type === "line") {
    return (
      <View
        style={[
          styles.abs,
          { left: box.left, top: box.top + box.height / 2, width: box.width, height: Math.max(1, 4 * k) },
          { backgroundColor: el.style?.stroke ?? theme.colors.text },
        ]}
      />
    );
  }
  if (el.type === "table" && el.table) {
    const rows = el.table.rows.slice(0, 8);
    return (
      <View style={[styles.abs, box, { borderColor: theme.colors.line, borderWidth: Math.max(0.5, 2 * k) }]}>
        {rows.map((row, i) => (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: a static drawing
            key={i}
            style={[styles.tableRow, { borderColor: theme.colors.line, borderBottomWidth: Math.max(0.5, 2 * k) }]}
          >
            {row.slice(0, 6).map((cell, j) => (
              <RNText
                // biome-ignore lint/suspicious/noArrayIndexKey: a static drawing
                key={j}
                allowFontScaling={false}
                numberOfLines={1}
                style={[
                  styles.tableCell,
                  { fontSize: Math.max(2, 26 * k), color: theme.colors.text, paddingHorizontal: 8 * k },
                  i === 0 && el.table?.header && styles.bold,
                ]}
              >
                {cell}
              </RNText>
            ))}
          </View>
        ))}
      </View>
    );
  }
  if (el.type === "chart") {
    const values = el.chart?.series[0]?.values.slice(0, 8) ?? [];
    const max = Math.max(1, ...values.map((v) => Math.abs(v)));
    return (
      <View style={[styles.abs, box, styles.chart, { gap: 8 * k, padding: 16 * k }]}>
        {values.map((v, i) => (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: a static drawing
            key={i}
            style={[
              styles.bar,
              { height: `${(Math.abs(v) / max) * 100}%`, backgroundColor: theme.colors.accent, borderRadius: 3 * k },
            ]}
          />
        ))}
      </View>
    );
  }
  const shape = el.type === "shape";
  const fill = shape ? shapeFill(theme, el.style) : undefined;
  const radius =
    el.style?.shape === "ellipse" ? Math.min(box.width, box.height) / 2 : shape ? (el.style?.radius ?? 12) * k : 0;
  const text = el.text ? richText(el.text) : "";
  const look = text ? textLook(theme, el) : null;
  return (
    <View
      style={[
        styles.abs,
        box,
        shape && fill && fill !== "none" ? { backgroundColor: fill, borderRadius: radius } : null,
        el.style?.stroke
          ? { borderColor: el.style.stroke, borderWidth: Math.max(0.5, (el.style.strokeWidth ?? 2) * k) }
          : null,
        opacity !== undefined ? { opacity } : null,
        {
          justifyContent: look?.valign === "middle" ? "center" : look?.valign === "bottom" ? "flex-end" : "flex-start",
        },
      ]}
    >
      {look ? (
        <RNText
          allowFontScaling={false}
          numberOfLines={Math.max(1, Math.floor(el.h / (look.size * look.lineHeight)))}
          style={{
            fontSize: Math.max(1, look.size * k),
            lineHeight: Math.max(1, look.size * look.lineHeight * k),
            color: look.color,
            fontWeight: look.weight >= 700 ? "700" : look.weight >= 600 ? "600" : "400",
            textAlign: look.align,
          }}
        >
          {text}
        </RNText>
      ) : null}
    </View>
  );
}

/** The board's own paper and ink, in both themes: a drawing of the file, no part of the screen. */
const BOARD = {
  ground: "#f6f4ee",
  dot: "#dcd8cc",
  frame: "#efece3",
  line: "#c9c4b5",
  ink: "#3d3d43",
  block: "#e6e2d6",
};
/** The room around what the board holds, and how far apart its dots stand. */
const BOARD_PAD = 14;
const BOARD_DOTS = 8;
/** The narrowest note whose words are drawn, and the most of them. */
const NOTE_READS = 24;
const NOTES_READ = 8;

/**
 * A canvas as a small map: its frames, notes, pictures, texts and arrows where they are, fitted to the box. `bare`: with
 * no words, for one drawn too small to read them.
 */
export const CanvasCover = memo(function CanvasCover({
  preview,
  width,
  height,
  bare = false,
}: {
  preview: CanvasPreview;
  width: number;
  height: number;
  bare?: boolean;
}) {
  if (width <= 0 || height <= 0) return null;
  const b = preview.bounds;
  const k = b
    ? Math.min((width - BOARD_PAD * 2) / Math.max(1, b.w), (height - BOARD_PAD * 2) / Math.max(1, b.h), 0.5)
    : 0;
  const X = (x: number) => (b ? (width - b.w * k) / 2 + (x - b.x) * k : 0);
  const Y = (y: number) => (b ? (height - b.h * k) / 2 + (y - b.y) * k : 0);
  const notes = preview.shapes
    .filter((s) => !bare && s.type === "note" && s.text && s.w * k >= NOTE_READS && !s.rot)
    .slice(0, NOTES_READ);
  return (
    <View style={{ width, height, backgroundColor: BOARD.ground }}>
      <Svg width={width} height={height} accessible={false}>
        <Defs>
          <Pattern id="dots" width={BOARD_DOTS} height={BOARD_DOTS} patternUnits="userSpaceOnUse">
            <Circle cx={BOARD_DOTS / 2} cy={BOARD_DOTS / 2} r={0.6} fill={BOARD.dot} />
          </Pattern>
        </Defs>
        <Rect width={width} height={height} fill="url(#dots)" />
        {b ? preview.shapes.map((s) => <BoardShape key={s.id} shape={s} k={k} X={X} Y={Y} />) : null}
      </Svg>
      {notes.map((s) => (
        <View
          key={s.id}
          style={[styles.note, { left: X(s.x) + 3, top: Y(s.y) + 3, width: s.w * k - 6, height: s.h * k - 6 }]}
        >
          <RNText
            allowFontScaling={false}
            style={{
              fontSize: Math.min(9, Math.max(5, 17 * k)),
              lineHeight: Math.min(11, Math.max(6.5, 21 * k)),
              color: inkOn(paperOf(s.color)),
            }}
          >
            {s.text}
          </RNText>
        </View>
      ))}
    </View>
  );
});

/** One thing on the board, drawn where it is at the map's scale. */
function BoardShape({
  shape: s,
  k,
  X,
  Y,
}: {
  shape: CanvasPreviewShape;
  k: number;
  X: (x: number) => number;
  Y: (y: number) => number;
}) {
  const at = { x: X(s.x), y: Y(s.y), width: Math.max(1, s.w * k), height: Math.max(1, s.h * k) };
  switch (s.type) {
    case "frame":
      return (
        <Rect
          {...at}
          rx={Math.min(6, 12 * k)}
          fill={BOARD.frame}
          stroke={BOARD.line}
          strokeWidth={0.75}
          fillOpacity={0.7}
        />
      );
    case "note":
      return <Rect {...at} rx={Math.min(3, 6 * k)} fill={paperOf(s.color)} />;
    case "arrow":
      return s.line ? (
        <Line
          x1={X(s.line.x1)}
          y1={Y(s.line.y1)}
          x2={X(s.line.x2)}
          y2={Y(s.line.y2)}
          stroke={BOARD.ink}
          strokeWidth={1}
        />
      ) : null;
    case "text":
      return (
        <Rect
          x={at.x}
          y={at.y + at.height * 0.3}
          width={at.width}
          height={Math.max(1.5, at.height * 0.4)}
          rx={1}
          fill={BOARD.line}
        />
      );
    case "draw":
      // A pen stroke: its points, from its box's corner, at the map's scale.
      return s.points?.length ? (
        <G transform={`translate(${at.x} ${at.y}) scale(${k})`}>
          <Path
            d={strokePath(s.points)}
            fill="none"
            stroke={s.stroke && s.stroke !== "none" ? s.stroke : BOARD.ink}
            strokeWidth={(s.tool === "marker" ? 3 : 1) / k}
            strokeOpacity={s.tool === "marker" ? 0.4 : 1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </G>
      ) : null;
    case "shape":
      return (
        <Rect {...at} rx={Math.min(4, 8 * k)} fill={s.color ?? BOARD.block} stroke={BOARD.line} strokeWidth={0.5} />
      );
    default:
      // Pictures, pages, files and pictures being made: a quiet block where they are.
      return <Rect {...at} rx={Math.min(4, 8 * k)} fill={BOARD.block} />;
  }
}

const styles = StyleSheet.create({
  bold: { fontWeight: "700" },
  slide: { overflow: "hidden" },
  sheet: { boxShadow: "0px 1px 3px rgba(0, 0, 0, 0.12)" },
  note: { position: "absolute", overflow: "hidden" },
  abs: { position: "absolute", overflow: "hidden" },
  tableRow: { flex: 1, flexDirection: "row", alignItems: "center" },
  tableCell: { flex: 1 },
  chart: { flexDirection: "row", alignItems: "flex-end" },
  bar: { flex: 1 },
});
