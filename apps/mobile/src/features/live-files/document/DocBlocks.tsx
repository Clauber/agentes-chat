import { blockText, type DocBlock, type DocImage, type DocTable, runsText } from "@agenteschat/live/document";
import { Image, type ImageSource } from "expo-image";
import { memo, type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type GestureResponderEvent,
  type HostInstance,
  ScrollView,
  StyleSheet,
  type TextInputInstance,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import type * as Y from "yjs";
import { corners, FADE_IN, FADE_OUT, Pressable, RADIUS, Text, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { CONTENT_MAX_SCALE } from "@/ui/type-scale";
import { CardMore } from "../../chat/CodeCard";
import type { Inline } from "../../chat/logic";
import { Table } from "../../chat/MessageSpans";
import { openTable } from "../../chat/TableCard";
import { pictureDrawn, pictureFade } from "../../files/source";
import type { Caret } from "../shared/words";
import { BlockField } from "./BlockField";
import { Chosen, Runs, runsWith, type TextSize, WordsBox, type WordsStyle, wordsStyle } from "./DocWords";
import { type BlockAct, blockActs, blockRuns, editable, listNumbers } from "./logic";
import { type PeerCaret, PeerCarets, PeerTags, sameCarets } from "./PeerCarets";
import { breaksCode, caretAt, type DrawnLine, roomOver, tallParts } from "./page";
import type { Places } from "./places";
import { cellRuns, rowsOnPage, tableRows, tableView } from "./table";
import { runsSlice } from "./text";
import type { Taken, Writing } from "./writing";

/** What every block of a document's page needs of it, the same object until one of these changes. */
export interface DocPage {
  doc: Y.Doc;
  writing: Writing;
  /** Whether this person may change the document. */
  edits: boolean;
  /** What asks the file's agent about a part of it ("Ask Flor for a change"). Null: there is none to ask. */
  asks: string | null;
  /** How wide its words are. */
  width: number;
  text: TextSize;
  picture: (asset: string) => ImageSource;
  /** The field of the block written in. */
  input: RefObject<TextInputInstance | null>;
  places: Places;
  /** Hears where the block written in stands: a finger that rests there is its field's. */
  writesAt: (row: HostInstance | null) => void;
  /** Chooses all of the document, as the system's own menu asks for in the block written in. Null: that block is it. */
  all: (() => void) | null;
  /** Does one of the things a screen reader does with a block. */
  act: (block: DocBlock, what: BlockAct) => void;
  /** With a screen reader and something chosen, a press on a block chooses up to it. */
  reaches: ((id: string) => void) | null;
}

export interface BlockRowProps {
  page: DocPage;
  block: DocBlock;
  /** The room over it, which is its own: a finger there takes it. */
  room: number;
  /** Its number in a numbered list. */
  number?: number | undefined;
  /** It is the one being written in. */
  taken?: Taken | null | undefined;
  /** The words in it a link's address is being typed for. */
  held?: Caret | null | undefined;
  /** What the person chose of it: some of its letters, or all of what isn't words. */
  chosen?: Caret | null | undefined;
  /** What is chosen begins or ends in it, where the round handles stand. */
  ends?: boolean;
  /** The others' carets in it. */
  carets?: readonly PeerCaret[] | undefined;
  /** Someone came to the page to see it. */
  lit?: boolean;
  /** Nothing is written in the document yet. */
  blank?: boolean;
}

/**
 * A block of a document's page (ADR 0200, ADR 0339). A tap on its words writes in them, the caret at the word under
 * the finger; a hold chooses it (`useChoosing`, for the whole page). It is drawn again only when something of its own
 * changed.
 */
export const BlockRow = memo(
  function BlockRow({
    page,
    block,
    room,
    number,
    taken,
    held,
    chosen,
    ends = false,
    carets,
    lit = false,
    blank = false,
  }: BlockRowProps) {
    const { colors: c, reducedMotion } = useTheme();
    const { t } = useTranslation();
    const { doc, writing, edits, asks, width, text, places, reaches } = page;
    const id = block.id ?? "";
    const words = useMemo(() => wordsStyle(block, c, text), [block, c, text]);
    const row = useRef<HostInstance>(null);
    const spot = useRef<HostInstance>(null);
    const lines = useRef<readonly DrawnLine[]>([]);
    /** Code's words, which go sideways within its card. */
    const code = useRef<HostInstance>(null);
    useLayoutEffect(() => (id ? places.put(id, { row, spot, lines }) : undefined), [places, id]);
    const light = lit ? (
      <Animated.View
        {...(reducedMotion ? null : { entering: FADE_IN, exiting: FADE_OUT })}
        pointerEvents="none"
        style={[styles.light, { top: Math.max(0, room - LIGHT), backgroundColor: c.plate }]}
      />
    ) : null;
    const writes = edits && editable(block);
    const written = writes ? taken : null;
    const writesHere = written != null;
    useLayoutEffect(() => {
      // Read again, its words fall on lines of their own.
      if (writesHere) lines.current = [];
    }, [writesHere]);
    const theirs =
      carets && editable(block) ? <PeerCarets carets={carets} block={block} words={words} width={width} /> : null;

    if (written)
      return (
        <View ref={row} collapsable={false} onLayout={() => page.writesAt(row.current)} style={{ paddingTop: room }}>
          {light}
          <WordsBox block={block} number={number} line={words.line} chosen={chosen != null}>
            <BlockField
              id={id}
              doc={doc}
              block={block}
              writing={writing}
              place={written.place}
              held={held ?? null}
              words={words}
              input={page.input}
              onAll={page.all}
            />
            {theirs}
          </WordsBox>
        </View>
      );

    const write = (at: number | null) => void writing.edit(id, at);
    const tap = ({ nativeEvent: { pageX, pageY, identifier } }: GestureResponderEvent) => {
      const view = (block.type === "code_block" ? code : spot).current;
      // A screen reader's press has no finger, and a text not drawn yet no lines.
      if (!view || identifier == null || lines.current.length === 0) return write(null);
      view.measureInWindow((x, y) => write(caretAt(blockText(block), lines.current, pageX - x, pageY - y)));
    };
    const onLines = (drawn: readonly DrawnLine[]) => {
      lines.current = drawn;
      if (ends) places.drawn();
    };
    /** Words read, with the others' carets over them. */
    const read = (box: RefObject<HostInstance | null>, part: ReactNode) => (
      <View ref={box} collapsable={false}>
        {part}
        {theirs}
      </View>
    );
    const whole = chosen != null;
    const body = () => {
      switch (block.type) {
        case "horizontal_rule":
          return (
            <View ref={spot} collapsable={false} style={styles.line}>
              <View style={[styles.rule, { backgroundColor: c.line2 }]} />
              {whole ? <Chosen style={styles.square} /> : null}
            </View>
          );
        case "image":
          return <Picture page={page} block={block} box={spot} chosen={whole} />;
        case "table":
          return <PageTable block={block} box={spot} chosen={whole} />;
        case "code_block":
          return (
            <WordsBox block={block} line={words.line} box={spot} chosen={whole}>
              <ReadCode
                text={block.text}
                words={words}
                width={width}
                onLines={onLines}
                around={(part) => read(code, part)}
              />
            </WordsBox>
          );
        case "blockquote":
          if (!editable(block)) return <QuoteParts page={page} blocks={block.blocks} box={spot} chosen={whole} />;
      }
      return (
        <WordsBox block={block} number={number} line={words.line}>
          {read(
            spot,
            <Words
              block={block}
              words={words}
              width={width}
              hint={blank && edits ? t("mobile.live.doc.placeholder") : undefined}
              chosen={chosen ?? null}
              onLines={onLines}
            />,
          )}
        </WordsBox>
      );
    };
    const table = block.type === "table" ? block : null;
    const line = block.type === "horizontal_rule";
    const label = table
      ? `${t("mobile.table.title")}, ${t("mobile.table.rows", { count: tableRows(table) })}`
      : line
        ? t("mobile.live.canvas.shapes.line")
        : null;
    const press =
      reaches && id
        ? () => reaches(id)
        : table
          ? () => openWhole(table)
          : writes
            ? tap
            : edits
              ? () => page.act(block, "select")
              : null;
    const says: Record<BlockAct, string> = {
      ask: asks ?? "",
      copy: t(table ? "mobile.table.copy" : "mobile.chat.copy"),
      select: t("mobile.live.canvas.tools.select"),
      delete: t("live.canvas.actions.delete"),
    };
    const acts = blank ? [] : blockActs(block, { asks: asks !== null, edits });
    return (
      <Pressable
        ref={row}
        {...(press ? { onPress: press } : {})}
        {...(ends ? { onLayout: places.drawn } : {})}
        accessibilityRole={block.type === "heading" ? "header" : press ? "button" : "text"}
        accessibilityHint={
          reaches
            ? t("mobile.live.doc.chooseHint")
            : writes
              ? t("mobile.live.doc.editHint")
              : press && !table
                ? says.select
                : undefined
        }
        {...(chosen ? { accessibilityState: { selected: true } } : {})}
        accessibilityActions={acts.map((name) => ({ name, label: says[name] }))}
        onAccessibilityAction={(e) => page.act(block, e.nativeEvent.actionName as BlockAct)}
        {...(label ? { accessibilityLabel: label } : {})}
        {...(line ? { hitSlop: SPACE[3] } : {})}
        style={{ paddingTop: room }}
      >
        {light}
        {body()}
        {carets && !editable(block) ? <PeerTags carets={carets} /> : null}
      </Pressable>
    );
  },
  (a, b) =>
    a.page === b.page &&
    a.block === b.block &&
    a.room === b.room &&
    a.number === b.number &&
    a.taken === b.taken &&
    sameCaret(a.held, b.held) &&
    sameCaret(a.chosen, b.chosen) &&
    a.ends === b.ends &&
    a.lit === b.lit &&
    a.blank === b.blank &&
    sameCarets(a.carets, b.carets),
);

const sameCaret = (a: Caret | null | undefined, b: Caret | null | undefined) =>
  a?.start === b?.start && a?.end === b?.end;

/** How far past a block's words the light on it goes. */
const LIGHT = SPACE[1];

/** Under this many letters no text is too tall to be drawn, one on every line. */
const SHORT = 150;

/**
 * A block's words, whatever their height: what falls between two letters of theirs is `children`'s to draw. Their own
 * lines, told to `onLines`, say where a very tall text is cut (`tallParts`).
 */
function BlockText({
  plain,
  words,
  width,
  faint = false,
  onLines,
  children,
}: {
  plain: string;
  words: WordsStyle;
  width: number;
  faint?: boolean;
  onLines?: ((lines: readonly DrawnLine[]) => void) | undefined;
  children: (start: number, end: number) => ReactNode;
}) {
  const { colors: c } = useTheme();
  const [cut, setCut] = useState<{ words: WordsStyle; width: number; parts: Caret[] } | null>(null);
  const style = [words.style, faint ? { color: c.faint } : null];
  if (cut?.words === words && cut.width === width)
    return (
      <View>
        {cut.parts.map(({ start, end }) => (
          <Text key={start} maxFontSizeMultiplier={CONTENT_MAX_SCALE} style={style}>
            {children(start, end)}
          </Text>
        ))}
      </View>
    );
  return (
    <Text
      maxFontSizeMultiplier={CONTENT_MAX_SCALE}
      {...(onLines || plain.length > SHORT
        ? {
            onTextLayout: (e) => {
              const { lines } = e.nativeEvent;
              onLines?.(lines);
              const parts = tallParts(plain, lines);
              if (parts) setCut({ words, width, parts });
            },
          }
        : {})}
      style={style}
    >
      {children(0, plain.length)}
    </Text>
  );
}

/** A paragraph's, a heading's or a short quote's words. */
function Words({
  block,
  words,
  width,
  hint = " ",
  chosen = null,
  onLines,
}: {
  block: DocBlock;
  words: WordsStyle;
  width: number;
  /** What it says with nothing written in it. */
  hint?: string | undefined;
  chosen?: Caret | null;
  onLines?: ((lines: readonly DrawnLine[]) => void) | undefined;
}) {
  const own = blockRuns(block);
  const plain = useMemo(() => runsText(own), [own]);
  // A paragraph that says nothing is chosen as the one space it is drawn with.
  const said = plain ? own : [{ text: hint }];
  const runs = chosen ? runsWith(said, plain ? chosen : { start: 0, end: hint.length }, "chosen") : said;
  return (
    <BlockText plain={plain} words={words} width={width} faint={!plain} onLines={onLines}>
      {(start, end) =>
        plain || chosen ? (
          <Runs
            runs={end - start < plain.length ? runsSlice(runs, start, end) : runs}
            size={words.size}
            strong={words.strong}
            ground={words.ground}
          />
        ) : (
          hint
        )
      }
    </BlockText>
  );
}

/** Code as it is read: its own lines, unbroken, moved sideways to the card's edges when they are longer than it. */
function ReadCode({
  text,
  words,
  width,
  onLines,
  around,
}: {
  text: string;
  words: WordsStyle;
  width: number;
  onLines?: ((lines: readonly DrawnLine[]) => void) | undefined;
  around: (part: ReactNode) => ReactNode;
}) {
  const breaks = useMemo(() => breaksCode(text, words.drawn), [text, words.drawn]);
  const code = around(
    <BlockText plain={text} words={words} width={width} onLines={onLines}>
      {(start, end) => text.slice(start, end) || " "}
    </BlockText>,
  );
  if (breaks) return code;
  return (
    <ScrollView
      horizontal
      // React Native's scroll view takes a tap to put the keyboard away before the block it is in hears of it.
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      style={styles.code}
      contentContainerStyle={[styles.codeIn, { minWidth: width }]}
    >
      {code}
    </ScrollView>
  );
}

/** What a part of the page that is chosen whole is given: where its box is told, and that it is chosen. */
interface Whole {
  box?: RefObject<HostInstance | null>;
  chosen?: boolean;
}

/** A quote of several blocks: each as itself, on the quote's card. It is written in on a computer. */
function QuoteParts({ page, blocks, box, chosen }: { page: DocPage; blocks: readonly DocBlock[] } & Whole) {
  const { colors: c } = useTheme();
  // They have no ids of their own: their place says which is which, and counts the items of a list.
  const parts = useMemo(() => blocks.map((block, i) => ({ ...block, id: String(i) })), [blocks]);
  const numbers = useMemo(() => listNumbers(parts), [parts]);
  const inside = useMemo(() => ({ ...page, width: page.width - SPACE[4] * 2 }), [page]);
  return (
    <View ref={box} collapsable={false} style={[styles.quote, { backgroundColor: c.raised }]}>
      {parts.map((part, i) => (
        <View key={part.id} style={{ paddingTop: roomOver(parts[i - 1], part) }}>
          <QuotePart page={inside} block={part} number={numbers.get(part.id)} />
        </View>
      ))}
      {chosen ? <Chosen /> : null}
    </View>
  );
}

function QuotePart({ page, block, number }: { page: DocPage; block: DocBlock; number: number | undefined }) {
  const { colors: c } = useTheme();
  const { text, width } = page;
  const words = useMemo(() => ({ ...wordsStyle(block, c, text), ground: c.raised }), [block, c, text]);
  if (block.type === "image") return <Picture page={page} block={block} />;
  if (block.type === "table") return <PageTable block={block} surface={c.raised} />;
  if (block.type === "horizontal_rule") return <View style={[styles.rule, { backgroundColor: c.line2 }]} />;
  if (block.type === "blockquote" && !editable(block)) return <QuoteParts page={page} blocks={block.blocks} />;
  if (block.type === "code_block")
    return (
      <BlockText plain={block.text} words={words} width={width}>
        {(start, end) => block.text.slice(start, end) || " "}
      </BlockText>
    );
  return (
    <WordsBox block={block} number={number} line={words.line}>
      <Words block={block} words={words} width={width} />
    </WordsBox>
  );
}

/** Pictures' own sizes, once known: one coming back stands at its height from its first frame. */
const sizes = new Map<string, { width: number; height: number }>();

/** A picture of the file: its share of the page's width, or its own size when nobody said one, never past the page. */
function Picture({ page, block, box, chosen }: { page: DocPage; block: DocImage } & Whole) {
  const { t } = useTranslation();
  const { colors: c, reducedMotion } = useTheme();
  const { asset } = block;
  const [size, setSize] = useState(() => sizes.get(asset));
  const [fade] = useState(() => (reducedMotion ? 0 : pictureFade(asset)));
  const width = block.width
    ? page.width * Math.max(0.1, Math.min(1, block.width))
    : Math.min(page.width, size?.width ?? page.width);
  const corner = Math.min(RADIUS.section, width / 6);
  const shape = corners(corner, corner, corner, Math.min(RADIUS.sm, corner));
  return (
    <View ref={box} collapsable={false} style={styles.picture}>
      <Image
        source={page.picture(asset)}
        recyclingKey={asset}
        contentFit="contain"
        transition={fade}
        accessibilityLabel={block.alt || t("mobile.files.type.image")}
        onLoad={({ source }) => {
          pictureDrawn(asset);
          if (size || source.width <= 0 || source.height <= 0) return;
          const own = { width: source.width, height: source.height };
          sizes.set(asset, own);
          setSize(own);
        }}
        style={[
          shape,
          { width, aspectRatio: size ? size.width / size.height : 4 / 3 },
          size ? null : { backgroundColor: c.raised },
        ]}
      />
      {chosen ? <Chosen style={shape} /> : null}
    </View>
  );
}

const drawCell = (cell: Inline[]) => <Runs runs={cellRuns(cell)} size={15} />;

/** The table on a screen of its own, with all of its rows, which scroll both ways and can be copied. */
const openWhole = (block: DocTable) => openTable({ ...tableView(block), draw: drawCell });

/** A table on the page, drawn as the conversation's own: its first rows, the rest a touch away. */
function PageTable({ block, surface, box, chosen }: { block: DocTable; surface?: string } & Whole) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const shown = rowsOnPage(block);
  const view = useMemo(() => tableView(block, shown), [block, shown]);
  const count = tableRows(block);
  return (
    <View ref={box} collapsable={false}>
      <Table {...view} surface={surface ?? c.bg} bare draw={drawCell} pressedWhole />
      {shown < count ? (
        <CardMore label={t("mobile.table.more", { count })} onPress={() => openWhole(block)} flat />
      ) : null}
      {chosen ? <Chosen style={styles.square} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  light: { position: "absolute", left: -SPACE[2], right: -SPACE[2], bottom: -LIGHT, borderRadius: RADIUS.md },
  // Past the card's own room, to its edges.
  code: { marginHorizontal: -SPACE[4] },
  codeIn: { paddingHorizontal: SPACE[4] },
  quote: {
    borderRadius: RADIUS.section,
    borderCurve: "continuous",
    overflow: "hidden",
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[3],
  },
  // Its light has some room around it, which takes none of the page's.
  line: { marginVertical: -SPACE[2], paddingVertical: SPACE[2] },
  rule: { height: StyleSheet.hairlineWidth },
  square: { borderRadius: RADIUS.sm },
  picture: { alignSelf: "flex-start" },
});
