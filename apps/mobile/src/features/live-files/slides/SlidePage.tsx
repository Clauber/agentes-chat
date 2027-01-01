import type { LiveSelection } from "@agenteschat/client";
import { LOCAL } from "@agenteschat/live";
import { richText } from "@agenteschat/live/rich";
import { addElement, arrange, deleteElements, type ElementView, updateElement } from "@agenteschat/live/slides";
import { useIsFocused } from "expo-router";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { type SharedValue, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Y from "yjs";
import { useScreenReaderOn } from "@/lib/screen-reader";
import {
  CHROME_MAX_SCALE,
  DOCK,
  Dock,
  dockRoom,
  type HeaderAction,
  Icon,
  IconButton,
  type IconName,
  PAGE_X,
  PixelOrbit,
  SkeletonOver,
  SOFT_BUTTON,
  Text,
  useFirstLoad,
  useTheme,
  useToast,
} from "@/ui";
import { useContentWidth, useReadableSide } from "@/ui/area";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { TakesOver } from "@/ui/TakesOver";
import { os } from "@/ui/Text";
import { moreAction } from "../../settings/parts";
import { usePushEnded } from "../../shared/hooks";
import { PaperAnchor, PaperBar, usePaper } from "../../shared/PaperPage";
import { copyText, useLatest } from "../../shared/parts";
import { setFollowing } from "../shared/follow";
import { type GlassAsk, GlassAsks, GlassDone, GlassTools, TOOLS_H, toolsShape } from "../shared/GlassTools";
import { inSections, undoItems } from "../shared/LiveBar";
import { pickAct } from "../shared/pick-act";
import type { LiveFile } from "../shared/useLiveFile";
import { useLiveStatus } from "../shared/useLiveStatus";
import { WordsGlass, wordsShape } from "../shared/WordsGlass";
import { useFileDock } from "../talk/FileDock";
import { useRevealHere } from "../talk/hooks";
import { PART_ICONS, type PartAct, partActs } from "./acts";
import { boxWords, placePhoto, takeBackBox, writeBox } from "./edits";
import { holdsText, partName, placeholderOf, shownSlides, slideHeight } from "./logic";
import { Notes } from "./Notes";
import { usePhotoPick } from "./photos";
import { useFilePictures } from "./pictures";
import { slideShowRoute } from "./routes";
import { SlideLine } from "./SlideLine";
import { RING_OUT, SlideBones } from "./SlidePaper";
import { SlideParts } from "./SlideParts";
import { SlidesLead } from "./SlidesLead";
import { SlideFontsContext } from "./SlideView";
import { STAGE_AIR, Stage } from "./Stage";
import { Strip } from "./Strip";
import { useDeck } from "./useDeck";
import { useInSight } from "./useInSight";
import { useSlideActs } from "./useSlideActs";
import { useSlideAttempt } from "./useSlideAttempt";

/** What the page reads and writes in until the file is here. */
const NOWHERE = new Y.Doc();
/** From the glass over the keyboard to the line of the notes one writes in. */
const CARET_ROOM = TOOLS_H + DOCK.keys.gap + SPACE[4];

/** What this person has in their hands, on which slide: a box's words, a part whose menu is open, the notes. */
type Held = { slide: string } & ({ what: "words" | "part"; el: string } | { what: "notes" });

type Add = "text" | "photo" | "slide";
const ADDS: readonly Add[][] = [["text", "photo"], ["slide"]];
const ADD_ICONS = { text: "textTool", photo: "photos", slide: "slides" } as const satisfies Record<Add, IconName>;

/**
 * One slide of a presentation on the phone (ADR 0196 §9, ADR 0339): the slides side by side, one to a page, the whole
 * of them as a strip under it, and what to say with this one. A tap on its words writes them in the glass at the foot,
 * the slide in sight over the keyboard and changing with every letter; on an empty picture picks its photo; a hold on
 * anything says what may be done to it. The glass asks for a change about this slide, and adds to it.
 */
export function SlidePage({ id, file, first }: { id: string; file: LiveFile; first: string }) {
  const { live, detail, title, room } = file;
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const toast = useToast();
  const attempt = useSlideAttempt();
  const insets = useSafeAreaInsets();
  const doc = room?.doc ?? NOWHERE;
  const { slides, theme, fonts } = useDeck(room);
  const edits = room !== null && live.mode === "edit";
  const picture = useFilePictures(live.orgId, id);
  const { index, slide, look } = useInSight(room, slides, first);
  const sight = slide?.id ?? null;
  const n = index + 1;
  const goTo = useLatest((slideId: string) => {
    // They look around by themselves.
    setFollowing(id, null);
    look(slideId);
  });

  // ── What is asked of it ────────────────────────────────────────────────────────────────────────────────────────
  const about = useMemo<LiveSelection | null>(
    () => (sight ? { label: t("live.slides.selection.slide", { n }), slide: sight } : null),
    [sight, n, t],
  );
  // Its words say what the Drive knows of the file until the file itself is here.
  const talk = useFileDock(detail, { edits: room ? edits : detail?.myAccess !== "view", inSight: about });
  const asks = talk.label !== null;
  const askAbout = (words: string): LiveSelection | null =>
    about && (words ? { ...about, text: words.slice(0, 200) } : about);
  const hands = useSlideActs({ room, fileId: id, count: slides.length, edits, talk, picture, onMade: goTo });

  // ── What is in this person's hands ─────────────────────────────────────────────────────────────────────────────
  const [holds, setHolds] = useState<Held | null>(null);
  // It stays on its slide: back there later, nothing is.
  if (holds && holds.slide !== sight) setHolds(null);
  const held = holds?.slide === sight ? holds : null;
  const letGo = (of: Held) => setHolds((now) => (now === of ? null : now));
  const part = held && held.what !== "notes" ? slide?.elements.find((el) => el.id === held.el) : undefined;
  const written = edits && held?.what === "words" ? held : null;
  const noting = edits && held?.what === "notes";
  const [tall, setTall] = useState(0);
  const scroll = useRef<KeyboardAwareScrollViewRef>(null);
  const write = (el: string) => {
    if (!sight) return;
    setFollowing(id, null);
    setHolds({ slide: sight, what: "words", el });
    // The slide stays in sight over the keyboard.
    scroll.current?.scrollTo({ y: 0, animated: true });
  };

  // A text box made here and left with nothing in it isn't kept.
  const made = useRef<string | null>(null);
  const leave = useLatest(({ slide: on, el }: { slide: string; el: string }) => {
    if (made.current !== el) return;
    made.current = null;
    if (edits) takeBackBox(doc, on, el);
  });
  useEffect(() => (written ? () => leave(written) : undefined), [written, leave]);

  const photos = usePhotoPick(live.orgId, id);
  const photo = async (into?: string) => {
    if (!sight) return;
    const [picked] = await photos.pick(1);
    if (picked) attempt(() => placePhoto(doc, sight, picked, into));
  };

  const doTo = (act: PartAct, el: ElementView) => {
    if (!sight) return;
    const words = holdsText(el) ? richText(el.text ?? []).trim() : "";
    switch (act) {
      case "ask":
        talk.write(askAbout(words));
        return;
      case "edit":
        write(el.id);
        return;
      case "copy":
        void copyText(words, { confirm: () => toast({ title: t("mobile.chat.copied"), icon: "check" }) });
        return;
      case "photo":
        void photo(el.id);
        return;
      case "cover":
      case "contain":
        attempt(() => updateElement(doc, sight, el.id, { fit: act }, LOCAL));
        return;
      case "front":
      case "back":
        attempt(() => arrange(doc, sight, [el.id], act, LOCAL));
        return;
      case "delete":
        attempt(() => deleteElements(doc, sight, [el.id], LOCAL));
    }
  };
  const hold = useLatest((el: ElementView) => {
    if (!slide) return;
    const { elements } = slide;
    const now: Held = { slide: slide.id, what: "part", el: el.id };
    setHolds(now);
    void pickAct<PartAct>({
      title: t(partName(el)),
      acts: partActs(el, { at: elements.findIndex(({ id: at }) => at === el.id), count: elements.length, edits, asks }),
      words: {
        ask: talk.label ?? "",
        edit: t("live.slides.menu.editText"),
        copy: t("mobile.chat.copy"),
        photo: t(el.asset ? "live.slides.image.replace" : "mobile.live.slides.pickPhoto"),
        cover: t("live.slides.image.cover"),
        contain: t("live.slides.image.contain"),
        front: t("live.slides.arrange.front"),
        back: t("live.slides.arrange.back"),
        delete: t("live.slides.menu.delete"),
      },
      icons: PART_ICONS,
      agentId: talk.agent?.id,
    }).then((act) => {
      letGo(now);
      if (act) doTo(act, el);
    });
  });
  const tap = useLatest((el: ElementView) => {
    if (!edits) return;
    if (holdsText(el)) write(el.id);
    else if (el.type === "image" && !el.asset) void photo(el.id);
    else hold(el);
  });
  const add = async () => {
    const what = await pickAct<Add>({
      title: t("live.slides.selection.slide", { n }),
      acts: ADDS,
      words: {
        text: t("mobile.live.slides.tools.text"),
        photo: t("mobile.live.slides.tools.photo"),
        slide: t("live.slides.tools.newSlide"),
      },
      icons: ADD_ICONS,
      agentId: undefined,
    });
    if (!what || !sight) return;
    if (what === "slide") hands.add(sight);
    else if (what === "photo") void photo();
    else
      attempt(() => {
        const el = addElement(doc, sight, { type: "text" }, LOCAL);
        made.current = el;
        write(el);
      });
  };

  // ── Everyone else ──────────────────────────────────────────────────────────────────────────────────────────────
  const inFront = useIsFocused();
  const changes = edits && held !== null;
  const theirs = part?.id;
  useEffect(() => {
    if (!room || !sight || !inFront) return;
    room.setLocal({
      mode: changes ? "editing" : "viewing",
      at: { slide: sight },
      sel: changes && theirs ? { slide: [theirs] } : undefined,
    });
  }, [room, sight, inFront, changes, theirs]);
  const arrived = usePushEnded();
  useRevealHere(id, arrived && slide !== null, ({ slide: to }) => {
    if (to) goTo(to);
  });

  // ── The page ───────────────────────────────────────────────────────────────────────────────────────────────────
  const { paper, onScroll } = usePaper();
  const read = useScreenReaderOn();
  const page = useContentWidth();
  const side = PAGE_X + useReadableSide();
  const width = page - side * 2;
  const { skeleton, landing } = useFirstLoad(room === null);
  const status = useLiveStatus(live);

  const { own, end } = slide ? hands.items(slide) : { own: [], end: [] };
  const name = slide ? t("mobile.live.slides.place", { n, count: slides.length }) : title;
  const more = moreAction(name, inSections({ own, undo: edits && room ? undoItems(t, room) : [], end }), {
    label: t("mobile.files.more"),
    cancel: t("mobile.common.cancel"),
  });
  const actions: HeaderAction[] = [
    ...(sight && shownSlides(slides).length > 0
      ? [
          {
            icon: "present" as const,
            sf: "play.rectangle" as const,
            label: t("live.slides.rail.presentFrom"),
            onPress: () => router.push(slideShowRoute(id, { at: sight })),
          },
        ]
      : []),
    ...(more ? [more] : []),
  ];

  const { agent, label } = talk;
  const ask = (words: () => string): GlassAsk | null =>
    agent && label
      ? {
          agentId: agent.id,
          label,
          onPress: () => {
            const on = askAbout(words());
            setHolds(null);
            talk.write(on);
          },
        }
      : null;
  const shape = written
    ? wordsShape(
        tall,
        <WordsGlass
          key={written.el}
          doc={doc}
          read={() => boxWords(doc, written.slide, written.el)}
          write={(words) => attempt(() => writeBox(doc, written.slide, written.el, words))}
          hint={t(
            part && placeholderOf({ ...part, text: [] }) === "title"
              ? "mobile.live.text.titlePlaceholder"
              : "mobile.live.text.placeholder",
          )}
          label={t(part ? partName(part) : "mobile.live.text.title")}
          ask={ask(() => boxWords(doc, written.slide, written.el)?.trim() ?? "")}
          onHeight={setTall}
          onClose={() => letGo(written)}
          onGone={() => {
            letGo(written);
            toast({ title: t("live.slides.errors.notFound"), icon: "x" });
          }}
        />,
      )
    : noting
      ? toolsShape("notes", <NotesTools ask={ask(() => "")} />)
      : (talk.shape ??
        talk.rest(edits && slide ? <Adds sending={photos.busy > 0} onPress={() => void add()} /> : undefined));

  return (
    <SlideFontsContext.Provider value={fonts}>
      <View style={[styles.page, { backgroundColor: c.bg }]}>
        <KeyboardAwareScrollView
          ref={scroll}
          onScroll={onScroll}
          bottomOffset={CARET_ROOM}
          disableScrollOnKeyboardHide
          // Android would show whatever takes the keyboard: it is the keyboard's own scrolling that follows the notes.
          scrollsChildToFocus={read}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          showsVerticalScrollIndicator={SCROLL_BARS}
          contentContainerStyle={{
            paddingTop: paper.covers + SPACE[4] - STAGE_AIR,
            paddingBottom: dockRoom(os, insets.bottom),
          }}
        >
          <PaperAnchor />
          {skeleton ? (
            <View style={[styles.bones, { top: paper.covers + SPACE[4], left: side, width }]}>
              <SkeletonOver leaving={landing}>
                <SlideBones width={width} step={slideHeight(width)} count={1} />
              </SkeletonOver>
            </View>
          ) : null}
          {slide ? (
            <Scrolled from={index * page}>
              {(x) => (
                <>
                  <Stage
                    slides={slides}
                    theme={theme}
                    picture={picture}
                    edits={edits}
                    sight={sight}
                    page={page}
                    side={side}
                    x={x}
                    onPass={look}
                    onTake={() => setFollowing(id, null)}
                    over={
                      <View pointerEvents="box-none" style={[styles.over, { left: side, width }]}>
                        <SlideParts
                          slide={slide}
                          name={name}
                          theme={theme}
                          width={width}
                          room={room}
                          taken={part?.id ?? null}
                          edits={edits}
                          asks={asks}
                          onTap={tap}
                          onHold={hold}
                          onBeside={Keyboard.dismiss}
                          onSlide={hands.menu}
                        />
                      </View>
                    }
                  />
                  <View style={[styles.line, { marginHorizontal: side }]}>
                    <SlideLine room={room} slideId={slide.id}>
                      <Known status={status} hidden={slide.hidden === true} />
                    </SlideLine>
                  </View>
                  {slides.length > 1 ? (
                    <View style={styles.strip}>
                      <Strip
                        slides={slides}
                        theme={theme}
                        picture={picture}
                        sight={sight}
                        page={page}
                        side={side}
                        x={x}
                        onPick={goTo}
                        onHold={hands.menu}
                      />
                    </View>
                  ) : null}
                </>
              )}
            </Scrolled>
          ) : null}
          {slide ? (
            <View style={[styles.notes, { marginHorizontal: side }]}>
              <TakesOver key={slide.id}>
                <Notes
                  doc={doc}
                  slideId={slide.id}
                  edits={edits}
                  onWriting={(writing) => {
                    if (!writing) return setHolds((now) => (now?.what === "notes" ? null : now));
                    setFollowing(id, null);
                    setHolds({ slide: slide.id, what: "notes" });
                  }}
                />
              </TakesOver>
            </View>
          ) : null}
        </KeyboardAwareScrollView>
        <PaperBar paper={paper} title={name} actions={actions} always />
        <Dock shape={shape} bright />
        <SlidesLead live={live} fileId={id} quiet={shape.key !== "rest"} onGo={look} />
      </View>
    </SlideFontsContext.Provider>
  );
}

/** How far the slides are scrolled, from the one they open at: an iPhone tells nothing of the place a list starts at. */
function Scrolled({ from, children }: { from: number; children: (x: SharedValue<number>) => ReactNode }) {
  return children(useSharedValue(from));
}

/** What one must know of the slide in sight: how the file stands, and that presenting skips it. */
function Known({ status, hidden }: { status: ReturnType<typeof useLiveStatus>; hidden: boolean }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const says = status ? t(`mobile.live.status.${status}`) : hidden ? t("mobile.live.slides.skipped") : null;
  if (!says) return null;
  const icon = status ? (status === "readOnly" ? "eye" : "wifi") : "eyeoff";
  return (
    <>
      <Icon name={icon} size={14} color={c.muted} />
      <Text variant="footnote" tone="muted" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
        {says}
      </Text>
    </>
  );
}

/** At the end of the glass: what one may add to the slide, or that a photo is on its way. */
function Adds({ sending, onPress }: { sending: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  if (sending)
    return (
      <View
        accessible
        accessibilityLabel={t("mobile.live.slides.tools.sending")}
        accessibilityState={{ busy: true }}
        style={styles.sending}
      >
        <PixelOrbit color="graphite" size={14} />
      </View>
    );
  return <IconButton soft icon="plus" label={t("mobile.live.slides.tools.add")} onPress={onPress} />;
}

/** The glass over the keyboard while one writes the notes. */
function NotesTools({ ask }: { ask: GlassAsk | null }) {
  const { t } = useTranslation();
  return (
    <GlassTools>
      {ask ? <GlassAsks {...ask} /> : null}
      <Text variant="cardTitle" tone="muted" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
        {t("live.slides.notes.title")}
      </Text>
      <GlassDone label={t("mobile.common.done")} onPress={() => Keyboard.dismiss()} />
    </GlassTools>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  // Over the slide that comes, in no room of its own.
  bones: { position: "absolute" },
  over: { position: "absolute", top: 0, bottom: 0 },
  // The stage and the strip keep room for what stands out of a slide: what is around them is where it would be anyway.
  line: { marginTop: -STAGE_AIR },
  strip: { marginTop: SPACE[3] - RING_OUT },
  notes: { marginTop: SPACE[6] - RING_OUT },
  sending: { width: SOFT_BUTTON, height: SOFT_BUTTON, alignItems: "center", justifyContent: "center" },
});
