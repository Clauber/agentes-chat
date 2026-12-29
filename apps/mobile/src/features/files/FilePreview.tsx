import { type Artifact, type ArtifactDetail, useArtifact } from "@agenteschat/client";
import { SLIDE_H, SLIDE_W } from "@agenteschat/live/slides";
import { Image } from "expo-image";
import { createContext, memo, type ReactNode, useContext, useMemo, useState } from "react";
import { Platform, Text as RNText, StyleSheet, View } from "react-native";
import { useTheme } from "@/ui";
import { cropLine } from "@/ui/crop";
import { flat } from "@/ui/flat";
import { RADIUS } from "@/ui/radius";
import { SPACE } from "@/ui/rhythm";
import { cardShape } from "../drive/logic";
import { CanvasCover, SlideSketch } from "../live-files/shared/LiveCover";
import { useOrgId } from "../shared/hooks";
import { MONO } from "../shared/parts";
import { makesSmall, pdfPreviewable } from "./logic";
import { type PageGrid, type PageLine, type PageShown, pageOf } from "./page";
import { PdfCover, useInSight } from "./pdf-preview";
import { pictureFade, pictureKey, useRemoteFile, useTilePicture } from "./source";
import { VideoStill } from "./VideoPlayer";

/*
 * A file as its own page, drawn small (ADR 0339): never an icon of its type. What it shows is `pageOf`'s; here it is
 * printed on white paper, at the size of the box it is given, from a card of the Drive to a picture before a name.
 */

const PICTURE: PageShown = { kind: "picture" };

/**
 * What a file's page shows, from its content at its version, shared with the viewer (null: not here yet). A file being
 * written keeps the page it had until its next version is read, so it never goes blank in between.
 */
export function useFilePage(a: Artifact): { page: PageShown | null; detail: ArtifactDetail | undefined } {
  // Its name says it is a picture: nothing to read, the picture itself is the page.
  const picture = cardShape(a) === "image";
  const read = useArtifact(useOrgId(), picture ? null : a.id, a.version).data;
  const [last, setLast] = useState<ArtifactDetail | undefined>(undefined);
  if (read && read !== last) setLast(read);
  const detail = read ?? (last?.id === a.id ? last : undefined);
  const content = detail?.content;
  const page = useMemo(
    () => (picture ? PICTURE : content ? pageOf(a.title, content) : null),
    [picture, content, a.title],
  );
  return { page, detail };
}

/** What a page is printed with, the same in both themes: it pictures the file's own paper, no part of the screen. */
const PRINT = {
  paper: "#ffffff",
  title: "#1a1a1d",
  words: "#4a4a50",
  quiet: "#a8a8af",
  line: "#e4e4ea",
  bar: "#dcdce2",
  plate: "#f1f1f4",
  cell: "#3d3d43",
  heading: "#14564f",
  headingPlate: "#eef6f3",
} as const;
const CHANGES = {
  add: { ink: "#1d6b3f", plate: "#e9f7ef", mark: "+" },
  del: { ink: "#9d2b22", plate: "#fdecea", mark: "-" },
  same: { ink: "#8a8a91", plate: undefined, mark: " " },
} as const;

/** The least a line of words takes with the room under it, a sheet's row and a line of code. */
const WORDS_LINE = 11 + SPACE[1];
const GRID_ROW = 19;
const CODE_LINE = 12;
/** No more of a paragraph is laid out than the tallest page could show. */
const WORDS_MOST = 420;
/** Drawn smaller than this its words are under 3 points tall: too small to read, they would be specks. */
const READS_FROM = 0.4;

const TooFar = createContext(false);
/** What stands where a page says something: its words or, from too far off to read them, a bar as long as they are. */
function useSaid(): (words: string) => ReactNode {
  const far = useContext(TooFar);
  return (words) => (far ? <RNText style={styles.bar}>{words}</RNText> : words);
}

export interface PageInsideProps {
  artifact: Artifact;
  page: PageShown | null;
  detail: ArtifactDetail | undefined;
  /** The box it fills. */
  width: number;
  height: number;
  /** How much smaller than on a card its words are drawn. */
  scale?: number;
  /** An agent writes in it now: the colour of the caret after its last words, when the page holds them all. */
  caret?: string | undefined;
}

/** A file's page from edge to edge of its box, on white paper: whoever draws it gives the box its corners. */
export function PageInside({ artifact: a, page, detail, width, height, scale = 1, caret }: PageInsideProps) {
  if (!page) return scale === 1 ? <Blank /> : null;
  if (page.kind === "picture") return <Picture artifact={a} detail={detail} points={width} />;
  if (page.kind === "slide") {
    // Its left side when it is wider than the box: every theme's words begin there.
    const w = Math.max(width, (height * SLIDE_W) / SLIDE_H);
    return (
      <View style={[styles.clip, { width, height }]}>
        <View style={{ marginTop: (height - (w * SLIDE_H) / SLIDE_W) / 2, width: w }}>
          <SlideSketch theme={page.preview.theme} slide={page.preview.first} width={w} bare />
        </View>
      </View>
    );
  }
  const drawn = (
    <Printed width={width} height={height} scale={scale}>
      {(at) =>
        page.kind === "words" ? (
          <Words lines={page.lines} height={at.height} rule={at.rule} caret={page.whole ? caret : undefined} />
        ) : page.kind === "grid" ? (
          <Grid grid={page} height={at.height} rule={at.rule} />
        ) : page.kind === "diff" ? (
          <Diff lines={page.lines} height={at.height} />
        ) : page.kind === "board" ? (
          <CanvasCover preview={page.preview} width={at.width} height={at.height} bare={at.far} />
        ) : (
          <View style={styles.center}>
            <RNText
              allowFontScaling={false}
              style={[styles.letters, { fontSize: Math.min(26, Math.round(at.width * 0.26)) }]}
            >
              {page.letters}
            </RNText>
          </View>
        )
      }
    </Printed>
  );
  if (page.kind === "video")
    return (
      <Still artifact={a} width={width} height={height}>
        {drawn}
      </Still>
    );
  // A PDF is its first page, over its letters until that is drawn, downloaded only once it is in sight.
  if (page.kind === "letters" && detail && pdfPreviewable(detail))
    return (
      <View style={{ width, height }}>
        <PdfCover detail={detail} waitForSight>
          {drawn}
        </PdfCover>
      </View>
    );
  return drawn;
}

/** A page of words with no file behind it, a wiki page's: what it is called and how it begins. */
export function PageOfWords({
  lines,
  ...box
}: {
  lines: readonly PageLine[];
  width: number;
  height: number;
  scale: number;
}) {
  return (
    <Printed {...box}>{(at) => <Words lines={lines} height={at.height} rule={at.rule} caret={undefined} />}</Printed>
  );
}

/** What a page holds, laid out at a card's size and drawn as much smaller as `scale` says. */
function Printed({
  width,
  height,
  scale,
  children,
}: {
  width: number;
  height: number;
  scale: number;
  children: (at: {
    width: number;
    height: number;
    /** How thick its lines are. */
    rule: number;
    /** Its words are too small to read. */
    far: boolean;
  }) => ReactNode;
}) {
  const at = { width: width / scale, height: height / scale };
  const far = scale < READS_FROM;
  // Hairlines drawn smaller than a screen's thinnest line would come and go by row.
  const rule = scale < 1 ? 1 : StyleSheet.hairlineWidth;
  return (
    <TooFar value={far}>
      <View style={[at, scale < 1 && { transformOrigin: "left top", transform: flat(scale) }]}>
        {children({ ...at, rule, far })}
      </View>
    </TooFar>
  );
}

/** Before its content comes: a page not written yet. */
function Blank() {
  return (
    <View style={styles.page}>
      {([70, 100, 92] as const).map((w) => (
        <View key={w} style={[styles.bone, { width: `${w}%` }]} />
      ))}
    </View>
  );
}

function Words({
  lines,
  height,
  rule,
  caret,
}: {
  lines: readonly PageLine[];
  height: number;
  rule: number;
  caret: string | undefined;
}) {
  // Where its last line ends: the caret after it shows only once all of that line is known to be in sight. It always
  // has its room, so showing it moves no word.
  const [foot, setFoot] = useState(Number.POSITIVE_INFINITY);
  const only = lines.length === 1 ? lines[0] : undefined;
  if (only?.kind === "code") return <Code text={only.text} most={Math.ceil(height / CODE_LINE)} style={styles.page} />;
  const seen = lines.length === 0 || foot <= height;
  const mark = caret ? <RNText style={[styles.caret, { color: seen ? caret : "transparent" }]}>|</RNText> : null;
  return (
    <View style={styles.page}>
      {lines.slice(0, Math.ceil(height / WORDS_LINE)).map((line, i) => (
        <Line
          // biome-ignore lint/suspicious/noArrayIndexKey: a static drawing
          key={i}
          line={line}
          rule={rule}
          {...(mark && i === lines.length - 1 ? { mark, onFoot: setFoot } : {})}
        />
      ))}
      {lines.length === 0 && mark ? <RNText style={styles.words}>{mark}</RNText> : null}
    </View>
  );
}

/**
 * One line of a page of words, or what stands in its place: a picture, a table, a rule. `mark` ends its words, and
 * `onFoot` hears how far down the page they go.
 */
function Line({
  line,
  rule,
  mark,
  onFoot,
}: {
  line: PageLine;
  rule: number;
  mark?: ReactNode;
  onFoot?: (y: number) => void;
}) {
  const said = useSaid();
  switch (line.kind) {
    case "rule":
      return <View style={[styles.rule, { height: rule }]} />;
    case "picture":
      return <View style={styles.picture} />;
    case "table":
      return (
        <View style={[styles.table, { borderWidth: rule }]}>
          <Grid grid={line.grid} height={line.grid.rows.length * GRID_ROW} rule={rule} />
        </View>
      );
    case "code":
      return <Code text={line.text} most={6} style={styles.plate} />;
    default: {
      const words = line.text.slice(0, WORDS_MOST);
      return (
        <RNText
          allowFontScaling={false}
          onLayout={onFoot ? ({ nativeEvent }) => onFoot(nativeEvent.layout.y + nativeEvent.layout.height) : undefined}
          style={[
            styles.words,
            line.kind === "title" && styles.title,
            line.kind === "head" && styles.head,
            // A quote on a plate, never a bar at its left edge.
            line.kind === "quote" && styles.plate,
            line.kind === "item" && line.level > 0 && { paddingLeft: line.level * SPACE[2] },
          ]}
        >
          {said(line.kind === "item" ? `${line.mark} ${words}` : words)}
          {mark}
        </RNText>
      );
    }
  }
}

/** Lines of code as they are written, each cut at the page's edge. */
function Code({ text, most, style }: { text: string; most: number; style: object }) {
  const said = useSaid();
  return (
    <View style={style}>
      <View style={styles.clip}>
        <RNText allowFontScaling={false} style={[styles.code, cropLine()]}>
          {said(text.split("\n", most).join("\n"))}
        </RNText>
      </View>
    </View>
  );
}

/** Rows of cells between lines that go on to the page's foot, as a sheet does. */
function Grid({ grid, height, rule }: { grid: PageGrid; height: number; rule: number }) {
  const said = useSaid();
  const most = Math.ceil(height / GRID_ROW);
  const edges = grid.columns.slice(0, -1).map((_, j) => grid.columns.slice(0, j + 1).reduce((a, b) => a + b, 0));
  return (
    <View style={{ height, overflow: "hidden" }}>
      {grid.head ? <View style={styles.heading} /> : null}
      {grid.rows.slice(0, most).map((cells, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a static drawing
        <View key={i} style={styles.row}>
          {cells.map((cell, j) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a static drawing
            <View key={j} style={[styles.cell, { width: `${(grid.columns[j] ?? 0) * 100}%` }]}>
              <RNText
                allowFontScaling={false}
                numberOfLines={1}
                style={[
                  styles.cellWords,
                  cell.bold && styles.bold,
                  grid.head && i === 0 && styles.headingWords,
                  cropLine(cell.align),
                ]}
              >
                {said(cell.text)}
              </RNText>
            </View>
          ))}
        </View>
      ))}
      {Array.from({ length: most }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a static drawing
        <View key={`across-${i}`} style={[styles.across, { top: (i + 1) * GRID_ROW - rule, height: rule }]} />
      ))}
      {edges.map((edge) => (
        <View key={`down-${edge}`} style={[styles.down, { left: `${edge * 100}%`, width: rule }]} />
      ))}
    </View>
  );
}

function Diff({ lines, height }: { lines: readonly { kind: "add" | "del" | "same"; text: string }[]; height: number }) {
  const said = useSaid();
  return (
    <View style={styles.diff}>
      {lines.slice(0, Math.ceil(height / (CODE_LINE + 1))).map((line, i) => {
        const look = CHANGES[line.kind];
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a static drawing
          <View key={i} style={[styles.change, look.plate ? { backgroundColor: look.plate } : null]}>
            <RNText allowFontScaling={false} numberOfLines={1} style={[styles.code, { color: look.ink }, cropLine()]}>
              {said(`${look.mark} ${line.text}`)}
            </RNText>
          </View>
        );
      })}
    </View>
  );
}

/**
 * A picture: the server's small copy (`useTilePicture`), wide enough for where it is shown (`points`), which the viewer
 * opens on while the whole picture loads. Its type says whether the server makes one when its details are here (a name
 * that doesn't say), else its name.
 */
function Picture({
  artifact: a,
  detail,
  points,
}: {
  artifact: Artifact;
  detail: ArtifactDetail | undefined;
  points: number;
}) {
  const picture = useTilePicture(useOrgId(), a.id, a.version, { points, small: makesSmall(detail, a.title) });
  if (!picture.source) return null;
  return (
    <Image
      source={picture.source}
      recyclingKey={picture.key}
      onLoad={picture.drawn}
      onError={picture.onError}
      // Kept decoded in memory too: one scrolled back or a list drawn again shows it without decoding it anew.
      cachePolicy="memory-disk"
      contentFit="cover"
      transition={picture.key ? pictureFade(picture.key) : 0}
      style={StyleSheet.absoluteFill}
      accessible={false}
    />
  );
}

/**
 * A video's still, a moment in (`VideoStill`, read once per version and shared with the message's tile and the viewer),
 * over its type's letters, which stay while it is read and when this phone can't open the video. Its link is read only
 * once it comes in sight: a page of files draws them all at once.
 */
function Still({
  artifact: a,
  width,
  height,
  children,
}: {
  artifact: Artifact;
  width: number;
  height: number;
  children: ReactNode;
}) {
  const sight = useInSight(true);
  const link = useRemoteFile(useOrgId(), sight.seen ? a.id : null, a.version);
  const source = useMemo(() => (link.data ? { uri: link.data.uri, headers: link.data.headers } : null), [link.data]);
  return (
    <View
      ref={sight.ref}
      collapsable={false}
      onLayout={sight.seen ? undefined : sight.look}
      style={{ width, height, backgroundColor: PRINT.paper }}
    >
      {children}
      <VideoStill source={source} stillKey={pictureKey(a.id, a.version)} />
    </View>
  );
}

/** What is only a drawing of the file beside its name: a screen reader hears the name. */
export const PAGE_UNREAD = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

/** White as an ink on a dark screen glares: a page stands a shade lower there. */
export function PageShade() {
  return useTheme().scheme === "dark" ? <View pointerEvents="none" style={styles.shade} /> : null;
}

/** On the tray that shares a file, its words are drawn at half a card's size. */
const ON_TRAY = 0.5;
/** A page's soft shadow on glass; on Android nothing casts one that doesn't float. */
const SHADOW = "0 4px 12px rgba(13, 20, 40, 0.12)";

/** A file as its own small page, before its name: white paper in both themes, a shade lower in dark. */
export const FilePage = memo(function FilePage({ artifact, width, height }: FilePageProps) {
  const { colors, scheme } = useTheme();
  const { page, detail } = useFilePage(artifact);
  return (
    <View
      {...PAGE_UNREAD}
      style={[
        styles.paper,
        {
          width,
          height,
          borderColor: colors.separator,
          boxShadow: scheme === "dark" || Platform.OS === "android" ? "" : SHADOW,
        },
      ]}
    >
      <PageInside artifact={artifact} page={page} detail={detail} width={width} height={height} scale={ON_TRAY} />
      <PageShade />
    </View>
  );
});

export interface FilePageProps {
  artifact: Artifact;
  width: number;
  height: number;
}

// Android pads a line above and below for the tallest letters of any language: on a page this small that is a line.
const TIGHT = Platform.OS === "android" ? ({ includeFontPadding: false } as const) : {};

const styles = StyleSheet.create({
  // The corner of what someone made: tight at its foot, as a bubble's and a request's paper.
  paper: {
    borderRadius: 10,
    borderBottomLeftRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: PRINT.paper,
    overflow: "hidden",
  },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0, 0, 0, 0.08)" },
  page: { flex: 1, padding: SPACE[3], gap: SPACE[1], overflow: "hidden" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  bone: { height: 5, borderRadius: 2, backgroundColor: PRINT.plate },
  // The words' own ground, with the letters lost in it.
  bar: { color: PRINT.bar, backgroundColor: PRINT.bar },
  words: { ...TIGHT, fontSize: 7.6, lineHeight: 11, color: PRINT.words },
  title: { fontSize: 12, lineHeight: 15, fontWeight: "700", color: PRINT.title },
  head: { fontSize: 8.5, lineHeight: 12, fontWeight: "700", color: PRINT.title },
  caret: { fontWeight: "700" },
  // The page drawn small: a plate's corner is the scale's smallest, its room in step.
  plate: {
    paddingHorizontal: SPACE[2],
    paddingVertical: SPACE[1],
    borderRadius: RADIUS.xs,
    backgroundColor: PRINT.plate,
    overflow: "hidden",
  },
  picture: { height: 36, borderRadius: RADIUS.xs, backgroundColor: PRINT.plate },
  table: { borderColor: PRINT.line, borderRadius: RADIUS.xs, overflow: "hidden" },
  rule: { backgroundColor: PRINT.line },
  clip: { overflow: "hidden" },
  code: { ...TIGHT, fontFamily: MONO, fontSize: 7.5, lineHeight: CODE_LINE, color: PRINT.words },
  heading: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: GRID_ROW,
    backgroundColor: PRINT.headingPlate,
  },
  row: { flexDirection: "row", height: GRID_ROW },
  cell: { height: GRID_ROW, justifyContent: "center", paddingHorizontal: SPACE[2], overflow: "hidden" },
  cellWords: { ...TIGHT, fontSize: 8, lineHeight: 12, color: PRINT.cell, fontVariant: ["tabular-nums"] },
  headingWords: { color: PRINT.heading },
  bold: { fontWeight: "700" },
  across: { position: "absolute", left: 0, right: 0, backgroundColor: PRINT.line },
  down: { position: "absolute", top: 0, bottom: 0, backgroundColor: PRINT.line },
  diff: { flex: 1, paddingVertical: SPACE[2], overflow: "hidden" },
  change: { height: CODE_LINE + 1, justifyContent: "center", paddingHorizontal: SPACE[2], overflow: "hidden" },
  letters: { fontWeight: "700", color: PRINT.quiet },
});
