import { type LiveSelection, nextFrame, useLiveDocVersion, useLivePeers } from "@agenteschat/client";
import { type DocBlock, documentSource } from "@agenteschat/live/document";
import {
  type Ref,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { type HostInstance, Keyboard, StyleSheet, type TextInputInstance, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import Animated, { useAnimatedReaction, useAnimatedRef, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import * as Y from "yjs";
import { useStillWhileScrolling } from "@/agent/live";
import { useScreenReaderOn } from "@/lib/screen-reader";
import {
  DOCK,
  Dock,
  dockRoom,
  type IconName,
  PAGE_X,
  Pressable,
  SkeletonOver,
  sfSymbolOf,
  useDockRoom,
  useFirstLoad,
  usePulse,
  useTheme,
  useToast,
} from "@/ui";
import { nearsEnd } from "@/ui/near-end";
import { useContentWidth, useReadableSide } from "@/ui/pane";
import { SPACE } from "@/ui/rhythm";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { os } from "@/ui/Text";
import { BackClears } from "../../shared/BackClears";
import { useDirectory, usePushEnded } from "../../shared/hooks";
import { KeepsKeys, letKeysGo } from "../../shared/KeepsKeys";
import { PaperBar, PaperHead, usePaper } from "../../shared/PaperPage";
import { copyText, errorHaptic, FocusLive, useLatest } from "../../shared/parts";
import { SheetHostProvider } from "../../shared/SheetHost";
import { FileChips } from "../shared/FileChips";
import { setFollowing } from "../shared/follow";
import { type GlassAsk, TOOLS_H } from "../shared/GlassTools";
import { Lead } from "../shared/Lead";
import { ClosedPage, useLiveActions } from "../shared/LiveBar";
import { usePeerLook } from "../shared/peers";
import { useLiveFile } from "../shared/useLiveFile";
import { useSaysDeleted } from "../shared/useSaysDeleted";
import { useFilePictures } from "../slides/pictures";
import { useFileDock } from "../talk/FileDock";
import { useRevealHere } from "../talk/hooks";
import { blockReader, placeOf } from "./blocks";
import { choiceName, choiceShape } from "./ChoiceGlass";
import { ChoiceHandles } from "./ChoiceHandles";
import { askChoice, choiceText, type Part, partsOf, wholeOf, wordsOfPart } from "./choice";
import { createChoosing } from "./choosing";
import { BlockRow, type DocPage } from "./DocBlocks";
import { useDocTextSize, wordsStyle } from "./DocWords";
import { formatShape } from "./FormatGlass";
import { type BlockAct, editable, isBlank, listNumbers } from "./logic";
import type { PeerCaret } from "./PeerCarets";
import { roomOver } from "./page";
import { createPlaces } from "./places";
import { useChoosing } from "./useChoosing";
import { createWriting, type WritingTrouble } from "./writing";

/** What the page reads and writes in until the file is here. */
const NOWHERE = { doc: new Y.Doc(), setLocal: () => {}, destroyed: true };

/** The blocks drawn while the page slides in: more than a screen of them. Then more each time their end comes near. */
const FIRST = 14;
const MORE = 40;
/** From the glass over the keyboard to the line one writes in. */
const CARET_ROOM = TOOLS_H + DOCK.keys.gap + SPACE[4];
/** How long the part a message is about stays lit. */
const LIT_MS = 1600;
/** Where what the page goes to comes to stand, as a share of the room between the bar and the glass, and how far down it may. */
const COMES_TO = 1 / 3;
const GOES_ON = 2 / 3;
/** The least room under the words that a finger may go on writing in. */
const UNDER = 96;

/** The blocks a message is about, from the one it names to the last, when it goes over several. */
function spanOf(blocks: readonly DocBlock[], from: string | undefined, to: string | undefined): string[] {
  const first = blocks.findIndex((b) => b.id === from);
  const last = blocks.findIndex((b) => b.id === to);
  if (first < 0) return [];
  return blocks.slice(first, Math.max(first, last) + 1).flatMap((b) => b.id ?? []);
}

/**
 * A document on the phone (ADR 0200, ADR 0339): its title and what one must know of it over its words, with whoever
 * else is in it at their carets. A tap on the words writes in them where they stand (`BlockRow`), under them it goes on
 * after them; each change goes into the file as the smallest edit of that block's words, so two people in one block both
 * keep theirs. A finger that rests on them chooses that block, and what it goes over from there (`useChoosing`). One
 * glass at the foot: the file's agent and the conversation (ADR 0199), or what may be done with what is in one's hands.
 * Pictures and tables are edited on a computer. `focusId`: a message of the conversation to open at.
 */
export function DocumentScreen({ id, focusId = null }: { id: string; focusId?: string | null }) {
  return (
    <SheetHostProvider>
      <FocusLive>
        <KeepsKeys>
          <DocumentPage id={id} focusId={focusId} />
        </KeepsKeys>
      </FocusLive>
    </SheetHostProvider>
  );
}

function DocumentPage({ id, focusId }: { id: string; focusId: string | null }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const toast = useToast();
  const dir = useDirectory();
  const insets = useSafeAreaInsets();
  const { live, detail, title, closed, room } = useLiveFile(id, "document", focusId);

  // ── What it holds ──────────────────────────────────────────────────────────────────────────────────────────────
  const { doc } = room ?? NOWHERE;
  const version = useLiveDocVersion(room, nextFrame);
  const reader = useMemo(() => blockReader(doc), [doc]);
  useEffect(() => reader.stop, [reader]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again after every change (`version`).
  const blocks = useMemo(() => reader.read(), [reader, version]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again after every change (`version`).
  const source = useMemo(() => documentSource(doc), [doc, version]);
  const numbers = useMemo(() => listNumbers(blocks), [blocks]);
  const blank = isBlank(blocks);

  // ── Writing in it ──────────────────────────────────────────────────────────────────────────────────────────────
  const edits = room !== null && live.mode === "edit";
  const input = useRef<TextInputInstance | null>(null);
  const trouble = useLatest((what: WritingTrouble) => {
    if (what === "refused") errorHaptic();
    toast({ title: t(TROUBLE[what].says), icon: TROUBLE[what].icon });
  });
  const writing = useMemo(
    () => createWriting({ room: room ?? NOWHERE, trouble, focus: () => input.current?.focus() }),
    [room, trouble],
  );
  const state = useSyncExternalStore(writing.subscribe, writing.state, writing.state);
  useEffect(() => writing.end, [writing]);
  const { taken } = state;
  const block = taken && edits ? blocks.find((b) => b.id === taken.id) : undefined;
  const written = block && editable(block) ? block : null;
  // Someone took the block out, or made it something the phone doesn't write in, or the file turned read-only.
  const lost = taken !== null && !written;
  useEffect(() => {
    if (lost) writing.end();
  }, [lost, writing]);
  const next = useRef<{ then: () => void; after: string } | null>(null);
  /** What changes the page once nobody writes in it: the keyboard goes first (`letKeysGo`), and the page after it. */
  const unwritten = useLatest((then: () => void) => {
    if (!taken) return then();
    next.current = { then, after: taken.id };
    letKeysGo(input, writing.end);
  });
  // In one change with the writing's end: drawn in between, the glass would show what it says at rest, and be gone.
  useEffect(
    () =>
      writing.subscribe(() => {
        const waits = next.current;
        const now = writing.state().taken;
        if (!waits || now?.id === waits.after) return;
        next.current = null;
        if (!now) waits.then();
      }),
    [writing],
  );

  // ── Choosing in it ─────────────────────────────────────────────────────────────────────────────────────────────
  const choosing = useMemo(
    () => createChoosing({ room: room ?? NOWHERE, read: reader.read, trouble }),
    [room, reader, trouble],
  );
  const choice = useSyncExternalStore(choosing.subscribe, choosing.state, choosing.state);
  // biome-ignore lint/correctness/useExhaustiveDependencies: found again after every change of either.
  const parts = useMemo(() => choosing.parts(), [choosing, choice.held, blocks]);
  const chosen = useMemo(() => new Map(parts.map((part) => [part.block.id, part])), [parts]);
  // Others took all of it out of the document.
  const gone = choice.held !== null && parts.length === 0;
  useEffect(() => {
    if (gone) choosing.lets();
  }, [gone, choosing]);
  /** They look around by themselves. */
  const alone = useLatest(() => setFollowing(id, null));
  const busy = taken !== null || choice.held !== null;
  useEffect(() => {
    if (busy) alone();
  }, [busy, alone]);

  // ── The glass at its foot ──────────────────────────────────────────────────────────────────────────────────────
  // Its words say what the Drive knows of the file until the file itself is here.
  const talk = useFileDock(detail, { edits: room ? edits : detail?.myAccess !== "view" });
  const asks = talk.label;
  const asker = talk.agent;
  /** The glass's own way to ask the file's agent. `about`: what is in one's hands, read before it is let go of. */
  const ask = (about: () => LiveSelection | null, first?: () => void): GlassAsk | null =>
    asker && asks
      ? {
          agentId: asker.id,
          label: asks,
          onPress: () => {
            const on = about();
            first?.();
            talk.write(on);
          },
        }
      : null;
  const aboutParts = (of: readonly Part[]) => {
    const on = askChoice(of);
    return on && { ...on, label: choiceName(t, of) };
  };
  const saysDeleted = useSaysDeleted(room);
  const copies = (of: readonly Part[]) => {
    const table = of.length === 1 && of[0]?.block.type === "table";
    const said = t(table ? "mobile.table.copied" : "mobile.chat.copied");
    void copyText(choiceText(of, numbers), { confirm: () => toast({ title: said, icon: "check" }) });
  };
  const removes = () => {
    if (choosing.takeOut()) saysDeleted();
  };
  const asking = talk.shape?.key === "write";
  /** Something else is chosen: the place to write about the last one gives way to it, and so does the writing. */
  const chooses = (then: () => void) => {
    if (asking) Keyboard.dismiss();
    unwritten(then);
  };
  const lets = useLatest(() => (asking ? Keyboard.dismiss() : choosing.lets()));
  // Once the words about it are on their way it has served.
  const sent = talk.shape?.key.startsWith("said") ?? false;
  useEffect(() => {
    if (sent) choosing.lets();
  }, [sent, choosing]);
  const inHand = parts.length > 0 && choice.phase === "hand" && !written;
  const shape = written
    ? formatShape({
        writing,
        state,
        block: written,
        ask: ask(writing.about, writing.end),
        onChoose: () => {
          const { start, end } = writing.here();
          const { id: of } = written;
          if (of) unwritten(() => choosing.pick(of, start, end));
        },
      })
    : inHand && !asking
      ? choiceShape({
          choosing,
          state: choice,
          parts,
          name: choiceName(t, parts),
          ask: ask(() => aboutParts(parts)),
          does: {
            copy: parts.some((part) => wordsOfPart(part).trim()) ? () => copies(parts) : null,
            remove: edits ? removes : null,
            lets,
          },
        })
      : (talk.shape ?? talk.rest());

  // ── The page ───────────────────────────────────────────────────────────────────────────────────────────────────
  const { paper, onScroll } = usePaper();
  const { hold, settle } = useStillWhileScrolling();
  const reads = useScreenReaderOn();
  const side = PAGE_X + useReadableSide();
  const width = useContentWidth() - side * 2;
  const text = useDocTextSize();
  const picture = useFilePictures(live.orgId, id);
  const [places] = useState(createPlaces);
  const act = useLatest((on: DocBlock, what: BlockAct) => {
    const all = partsOf([on], wholeOf(on));
    const takes = () => {
      if (!on.id) return;
      choosing.hold(on.id);
      choosing.lifts();
    };
    switch (what) {
      case "ask":
        writing.end();
        talk.write(aboutParts(all));
        return;
      case "copy":
        copies(all);
        return;
      case "select":
        chooses(takes);
        return;
      case "delete":
        takes();
        removes();
    }
  });

  // A long document comes as it is read: its first screens at once, the rest ahead of the finger.
  const arrived = usePushEnded();
  const [asked, setAsked] = useState(FIRST);
  const count = arrived ? asked : Math.min(asked, FIRST);
  const shown = useMemo(() => (count < blocks.length ? blocks.slice(0, count) : blocks), [blocks, count]);
  const grow = useLatest(() => {
    // Once its end was near all of it is drawn, and what comes after it too.
    if (room) startTransition(() => setAsked((n) => (n + MORE < blocks.length ? n + MORE : Infinity)));
  });
  const screen = useSharedValue(0);
  const tall = useSharedValue(0);
  const { y, bar } = paper;
  useAnimatedReaction(
    () => (nearsEnd(y.get(), screen.get(), tall.get()) ? tall.get() : 0),
    (at, was) => {
      if (at > 0 && at !== was) scheduleOnRN(grow);
    },
    [y, screen, tall, grow],
  );

  const list = useAnimatedRef<Animated.ScrollView>();
  const whole = useRef<HostInstance>(null);
  const area = useRef<HostInstance>(null);
  const top = useSharedValue(0);
  const head = useRef(0);
  const foot = useDockRoom(shape.height);
  const reached = useMemo(
    () => shown.flatMap((b, i) => (b.id ? [{ id: b.id, block: b, room: roomOver(shown[i - 1], b) }] : [])),
    [shown],
  );
  const fingers = useChoosing({
    choosing,
    sight: { list, y, screen, tall, top, bar, foot, head },
    area,
    places,
    blocks: reached,
    ended: shown === blocks,
    taken: taken?.id ?? null,
    on: !reads && !blank,
    onLifts: () => chooses(choosing.lifts),
  });
  const { writesAt } = fingers;
  const chooseAll = useLatest(() => chooses(choosing.all));
  const all = blocks.length > 1 && !reads ? chooseAll : null;
  // With a screen reader the blocks themselves are pressed, and one that is pressed next takes the choice up to it.
  const grows = reads && inHand;
  const reach = useCallback((at: string) => void choosing.over(at), [choosing]);
  const page = useMemo<DocPage>(
    () => ({
      doc,
      writing,
      edits,
      asks,
      width,
      text,
      picture,
      input,
      places,
      writesAt,
      all,
      act,
      reaches: grows ? reach : null,
    }),
    [doc, writing, edits, asks, width, text, picture, places, writesAt, all, act, grows, reach],
  );

  // ── Everyone else, and the part a message is about ─────────────────────────────────────────────────────────────
  const peers = useLivePeers(room);
  const look = usePeerLook();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a caret stands elsewhere after a change (`version`).
  const carets = useMemo(() => {
    const out = new Map<string, PeerCaret[]>();
    for (const { self, state: theirs, user, clientId } of peers) {
      const at = self ? null : placeOf(doc, theirs);
      if (!at) continue;
      const caret = { key: clientId, ...look(user), at: at.at };
      out.set(at.block, [...(out.get(at.block) ?? []), caret]);
    }
    return out;
  }, [peers, look, doc, version]);
  /** What the page goes to: the part a message is about, lit for a moment, or the one whom one follows is at. */
  const [goal, setGoal] = useState<{ block: string; lit: ReadonlySet<string> } | null>(null);
  const bring = (to: string | undefined, lit: readonly string[]) => {
    const at = blocks.findIndex((b) => b.id === to);
    if (!to || at < 0) return;
    setAsked((n) => Math.max(n, at + 1));
    setGoal({ block: to, lit: new Set(lit) });
  };
  useRevealHere(id, arrived && blocks.length > 0, ({ block: from, toBlock }) =>
    bring(from, spanOf(blocks, from, toBlock)),
  );
  const rest = dockRoom(os, insets.bottom);
  useLayoutEffect(() => {
    if (!goal) return;
    // Once it is drawn: Android runs a command before what the same commit brings.
    const frame = requestAnimationFrame(() =>
      places.get(goal.block)?.row.current?.measureInWindow((_x, at) => {
        const under = at - top.get() - bar;
        const sight = screen.get() - bar - rest;
        // In sight already, with room under it for whoever writes there to go on: the page keeps still.
        if (under >= 0 && under < sight * GOES_ON) return;
        list.current?.scrollTo({ y: Math.max(0, y.get() + under - sight * COMES_TO), animated: true });
      }),
    );
    const out = setTimeout(() => setGoal(null), LIT_MS);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(out);
    };
  }, [goal, places, list, y, top, bar, screen, rest]);

  const { skeleton, landing } = useFirstLoad(room === null);
  const actions = useLiveActions({
    live,
    title,
    detail,
    menu: blank
      ? []
      : [
          {
            icon: "choose",
            sf: sfSymbolOf("choose") ?? "circle",
            label: t("live.canvas.actions.selectAll"),
            onPress: chooseAll,
          },
        ],
  });
  if (closed) return <ClosedPage reason={closed} title={title} />;
  const held = state.over === "address" ? writing.linking() : null;
  const maker = detail ? dir.nameOf(detail.createdBy) : "";
  const ends = [parts[0]?.block.id, parts.at(-1)?.block.id];
  return (
    <View
      ref={whole}
      onLayout={() => whole.current?.measureInWindow((_x, at) => top.set(at))}
      style={[styles.page, { backgroundColor: c.bg }]}
    >
      <KeyboardAwareScrollView
        ref={list as unknown as Ref<KeyboardAwareScrollViewRef>}
        onScroll={onScroll}
        onLayout={(e) => screen.set(e.nativeEvent.layout.height)}
        onContentSizeChange={(_width, height) => tall.set(height)}
        onScrollBeginDrag={() => {
          hold();
          alone();
        }}
        onScrollEndDrag={settle}
        onMomentumScrollBegin={hold}
        onMomentumScrollEnd={settle}
        bottomOffset={CARET_ROOM}
        // Where the writing was is where one goes on reading.
        disableScrollOnKeyboardHide
        // Android would show whatever takes the keyboard, and a field that comes with it has no place yet: the page went
        // to its top at every Return. It is the keyboard's own scrolling that follows the writing.
        scrollsChildToFocus={reads}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={SCROLL_BARS}
        contentContainerStyle={[styles.content, { paddingBottom: rest }]}
      >
        <PaperHead
          paper={paper}
          title={title || " "}
          chips={
            <FileChips
              live={live}
              kind="document"
              detail={detail}
              from={
                source
                  ? {
                      name: source.name,
                      said: t("mobile.live.talk.imported", { name: maker, file: source.name }).replace(/<\/?\d>/g, ""),
                    }
                  : undefined
              }
            />
          }
        />
        <View
          ref={area}
          onLayout={(e) => {
            head.current = e.nativeEvent.layout.y;
          }}
          collapsable={false}
          style={styles.area}
        >
          <GestureDetector gesture={fingers.hold}>
            <View collapsable={false} style={[styles.words, { paddingHorizontal: side }, edits ? null : styles.read]}>
              <View style={styles.rows}>
                {skeleton ? (
                  <SkeletonOver leaving={landing}>
                    <DocumentBones text={text} />
                  </SkeletonOver>
                ) : null}
                {shown.map((b, i) => (
                  <BlockRow
                    key={b.id ?? `at-${i}`}
                    page={page}
                    block={b}
                    room={roomOver(blocks[i - 1], b)}
                    number={b.id ? numbers.get(b.id) : undefined}
                    taken={b === written ? taken : null}
                    held={b === written ? held : null}
                    chosen={b.id ? chosen.get(b.id) : undefined}
                    ends={b.id !== undefined && ends.includes(b.id)}
                    carets={b.id ? carets.get(b.id) : undefined}
                    lit={b.id !== undefined && (goal?.lit.has(b.id) ?? false)}
                    blank={blank}
                  />
                ))}
                {edits && shown === blocks ? (
                  <Pressable
                    onPress={writing.under}
                    accessibilityRole="button"
                    accessibilityLabel={t("mobile.live.doc.add")}
                    style={styles.under}
                  />
                ) : null}
              </View>
              {parts.length > 0 && !reads ? (
                // With something chosen, a tap anywhere in the words lets go of it and does nothing else.
                <Pressable accessible={false} focusable={false} onPress={lets} style={StyleSheet.absoluteFill} />
              ) : null}
            </View>
          </GestureDetector>
          {inHand && !asking && !reads ? (
            <ChoiceHandles
              parts={parts}
              places={places}
              area={area}
              text={text}
              gestures={fingers.handles}
              grips={fingers.grips}
              onStand={fingers.shows}
            />
          ) : null}
        </View>
      </KeyboardAwareScrollView>
      <PaperBar paper={paper} title={title} actions={actions} />
      <Dock shape={shape} />
      <Lead
        live={live}
        fileId={id}
        quiet={written !== null || talk.shape !== null || parts.length > 0}
        place={(theirs) => placeOf(doc, theirs)?.block}
        onGo={(theirs) => bring(placeOf(doc, theirs)?.block, [])}
      />
      <BackClears filtered={inHand && !asking} onWhole={lets} />
    </View>
  );
}

const TROUBLE = {
  refused: { says: "live.canvas.errors.other", icon: "x" },
  noWord: { says: "mobile.live.doc.linkChoose", icon: "info" },
  noAddress: { says: "mobile.live.doc.linkBad", icon: "x" },
} as const satisfies Record<WritingTrouble, { says: string; icon: IconName }>;

/** The page while the document is on its way: a paragraph's lines where its own will stand. */
function DocumentBones({ text }: { text: DocPage["text"] }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const pulse = usePulse();
  const { line, drawn } = wordsStyle(PARAGRAPH, c, text);
  return (
    <Animated.View
      accessible
      accessibilityLabel={t("mobile.common.loading")}
      accessibilityState={{ busy: true }}
      style={pulse}
    >
      {BONES.map((share) => (
        <View key={share} style={{ height: line, justifyContent: "center" }}>
          <View
            style={{ width: `${share * 100}%`, height: drawn * 0.7, borderRadius: drawn, backgroundColor: c.plate }}
          />
        </View>
      ))}
    </Animated.View>
  );
}
const PARAGRAPH: DocBlock = { type: "paragraph", runs: [] };
const BONES = [0.94, 0.86, 0.9, 0.58] as const;

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1 },
  // From one side of the page to the other: a finger may rest beside a block, and the handles reach past its words.
  area: { flexGrow: 1 },
  words: { flexGrow: 1, paddingTop: SPACE[6] },
  // For the last block's handle, which stands under it. Who writes in the document has more under it.
  read: { paddingBottom: SPACE[8] },
  rows: { flexGrow: 1 },
  under: { flexGrow: 1, minHeight: UNDER },
});
