import type { LiveRoom } from "@agenteschat/client";
import { excerpt } from "@agenteschat/client/lib/text";
import { type SlideView as SlideData, slideText, type ThemeId } from "@agenteschat/live/slides";
import { useIsFocused } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type FlatListInstance, StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStillWhileScrolling } from "@/agent/live";
import {
  Button,
  CHROME_MAX_SCALE,
  Dock,
  dockRoom,
  EmptyState,
  Icon,
  PAGE_X,
  PageChip,
  PressScale,
  SkeletonOver,
  Text,
  useFirstLoad,
  useReducedMotion,
  useTheme,
} from "@/ui";
import { MOVES_WITH } from "@/ui/entrances";
import { router } from "@/ui/navigation";
import { useContentWidth, useReadableSide } from "@/ui/pane";
import { SPACE } from "@/ui/rhythm";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { os } from "@/ui/Text";
import { usePushEnded } from "../../shared/hooks";
import { PaperBar, PaperHead, usePaper } from "../../shared/PaperPage";
import { useLatest } from "../../shared/parts";
import { FileChips } from "../shared/FileChips";
import { setFollowing } from "../shared/follow";
import { useLiveActions } from "../shared/LiveBar";
import type { LiveFile } from "../shared/useLiveFile";
import { useFileDock } from "../talk/FileDock";
import { useRevealHere } from "../talk/hooks";
import { shownSlides, slideHeight } from "./logic";
import { useFilePictures } from "./pictures";
import { slideRoute, slideShowRoute } from "./routes";
import { SLIDE_LINE, SlideLine } from "./SlideLine";
import { SlideBones, SlidePaper, SlideRing, useSlideFrame } from "./SlidePaper";
import { SlidesLead } from "./SlidesLead";
import { type PictureOf, SlideFontsContext } from "./SlideView";
import { useDeck } from "./useDeck";
import { useSlideActs } from "./useSlideActs";

/** Under a slide, the line that says which it is and who is on it; then what parts it from the next one. */
const UNDER = SLIDE_LINE + SPACE[4];
/** How long the slide a message is about stays lit. */
const LIT_MS = 1600;

/**
 * A presentation on the phone (ADR 0196 §9, ADR 0339): its title and what one must know of it, "Present" first, over its
 * slides one under the other, each with its number and whoever is on it. A tap opens a slide on a page of its own (the
 * same screen with `slide`), a hold says what may be done to it. A message's line about a slide shows it here, and
 * whom one follows brings theirs in sight.
 */
export function DeckPage({ id, file }: { id: string; file: LiveFile }) {
  const { live, detail, title, room } = file;
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const deck = useDeck(room);
  const { slides } = deck;
  const edits = room !== null && live.mode === "edit";
  const picture = useFilePictures(live.orgId, id);
  // Its words say what the Drive knows of the file until the file itself is here.
  const talk = useFileDock(detail, { edits: room ? edits : detail?.myAccess !== "view" });
  const hands = useSlideActs({
    room,
    fileId: id,
    count: slides.length,
    edits,
    talk,
    picture,
    onMade: (made, how) => {
      if (how === "new") router.push(slideRoute(id, made));
    },
  });

  // Over all of them, nobody is on any one: said again on the way back from one.
  const inFront = useIsFocused();
  useEffect(() => {
    if (inFront) room?.setLocal({ mode: "viewing", at: undefined, sel: undefined });
  }, [room, inFront]);

  // ── The page ───────────────────────────────────────────────────────────────────────────────────────────────────
  const { paper, onScroll } = usePaper();
  const { hold, settle } = useStillWhileScrolling();
  const side = PAGE_X + useReadableSide();
  const width = useContentWidth() - side * 2;
  const tall = Math.round(slideHeight(width)) + UNDER;
  const list = useRef<FlatListInstance>(null);
  // What stands over the first slide: a list goes by its own places to one further down.
  const head = useRef(0);
  const show = useLatest((slideId: string) => {
    const index = slides.findIndex((s) => s.id === slideId);
    if (index >= 0) list.current?.scrollToIndex({ index, animated: !reduced, viewPosition: 0.3 });
    return index >= 0;
  });
  const [lit, setLit] = useState<string | null>(null);
  useEffect(() => {
    if (!lit) return;
    const out = setTimeout(() => setLit(null), LIT_MS);
    return () => clearTimeout(out);
  }, [lit]);
  const arrived = usePushEnded();
  useRevealHere(id, arrived && slides.length > 0, ({ slide }) => {
    if (!slide || !show(slide)) return;
    setFollowing(id, null);
    setLit(slide);
  });

  const { skeleton, landing } = useFirstLoad(room === null);
  const actions = useLiveActions({
    live,
    title,
    detail,
    menu: edits
      ? [{ icon: "palette", sf: "paintpalette", label: t("live.slides.tools.theme"), onPress: hands.theme }]
      : [],
  });
  const open = useCallback((slide: string) => router.push(slideRoute(id, slide)), [id]);
  const shape = talk.shape ?? talk.rest();
  return (
    <SlideFontsContext.Provider value={deck.fonts}>
      <View style={[styles.page, { backgroundColor: c.bg }]}>
        <Animated.FlatList
          ref={list}
          data={slides}
          keyExtractor={(slide) => slide.id}
          extraData={lit}
          renderItem={({ item }) => (
            <SlideRow
              slide={item}
              theme={deck.theme}
              side={side}
              width={width}
              height={tall}
              picture={picture}
              room={room}
              lit={item.id === lit}
              onOpen={open}
              onHold={hands.menu}
            />
          )}
          getItemLayout={(_, index) => ({ length: tall, offset: head.current + tall * index, index })}
          itemLayoutAnimation={reduced ? undefined : MOVES_WITH}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          windowSize={7}
          onScroll={onScroll}
          onScrollBeginDrag={() => {
            hold();
            // They look around by themselves.
            setFollowing(id, null);
          }}
          onScrollEndDrag={settle}
          onMomentumScrollBegin={hold}
          onMomentumScrollEnd={settle}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          showsVerticalScrollIndicator={SCROLL_BARS}
          contentContainerStyle={{ paddingBottom: dockRoom(os, insets.bottom) }}
          ListHeaderComponentStyle={styles.head}
          ListHeaderComponent={
            <View
              onLayout={(e) => {
                head.current = e.nativeEvent.layout.height;
              }}
            >
              <PaperHead
                paper={paper}
                title={title || " "}
                chips={
                  <FileChips live={live} kind="slides" detail={detail}>
                    {room === null || shownSlides(slides).length > 0 ? (
                      <PageChip
                        key="present"
                        strong
                        label={t("live.shell.present")}
                        leading={(color) => <Icon name="present" size={18} color={color} />}
                        onPress={() => router.push(slideShowRoute(id))}
                      />
                    ) : null}
                  </FileChips>
                }
              />
              <View style={styles.first} />
              {skeleton ? (
                // Over the slides that come, in no room of its own.
                <View style={[styles.bones, { marginHorizontal: side }]}>
                  <SkeletonOver leaving={landing}>
                    <SlideBones width={width} step={tall} count={3} />
                  </SkeletonOver>
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            room ? (
              <EmptyState
                size="page"
                icon="slides"
                title={t("live.slides.empty.title")}
                {...(edits
                  ? {
                      subtitle: t("live.slides.empty.body"),
                      action: (
                        <Button
                          variant="primary"
                          centered
                          label={t("live.slides.empty.add")}
                          onPress={() => hands.add(null)}
                        />
                      ),
                    }
                  : {})}
              />
            ) : undefined
          }
          ListFooterComponent={
            edits && slides.length > 0 ? (
              <View style={{ marginHorizontal: side }}>
                <Button
                  variant="secondary"
                  wide
                  label={t("live.slides.tools.newSlide")}
                  leading={(color) => <Icon name="plus" size={20} color={color} />}
                  onPress={() => hands.add(null)}
                />
              </View>
            ) : undefined
          }
        />
        <PaperBar paper={paper} title={title} actions={actions} />
        <Dock shape={shape} bright />
        <SlidesLead live={live} fileId={id} quiet={talk.shape !== null} onGo={show} />
      </View>
    </SlideFontsContext.Provider>
  );
}

/** One slide among the others, its number and whoever is on it under it. */
const SlideRow = memo(function SlideRow({
  slide,
  theme,
  side,
  width,
  height,
  picture,
  room,
  lit,
  onOpen,
  onHold,
}: {
  slide: SlideData;
  theme: ThemeId;
  side: number;
  width: number;
  height: number;
  picture: PictureOf;
  room: LiveRoom | null;
  lit: boolean;
  onOpen: (slideId: string) => void;
  onHold: (slide: SlideData) => void;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const frame = useSlideFrame(width);
  const n = slide.index + 1;
  // Which slide it is, and how it begins: its picture says nothing to who listens.
  const says = useMemo(() => excerpt(slideText(slide), 80, 1), [slide]);
  const name = t(slide.hidden ? "live.slides.rail.slideHidden" : "live.slides.rail.slide", { n });
  return (
    <View style={{ height, paddingHorizontal: side }}>
      <View>
        <PressScale
          haptic={false}
          to={0.98}
          onPress={() => onOpen(slide.id)}
          onLongPress={() => onHold(slide)}
          accessibilityRole="button"
          accessibilityLabel={says ? `${name}, ${says}` : name}
          accessibilityHint={t("mobile.live.slides.openHint")}
          accessibilityActions={[{ name: "menu", label: t("live.slides.rail.more", { n }) }]}
          onAccessibilityAction={() => onHold(slide)}
          style={frame}
        >
          <SlidePaper
            slide={slide}
            theme={theme}
            width={width}
            picture={picture}
            mode="thumb"
            faded={slide.hidden === true}
          />
        </PressScale>
        {lit ? <SlideRing width={width} /> : null}
      </View>
      <SlideLine room={room} slideId={slide.id}>
        <Text
          variant="footnote"
          tone="muted"
          maxFontSizeMultiplier={CHROME_MAX_SCALE}
          // Its slide's name says it.
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.number}
        >
          {n}
        </Text>
        {slide.hidden ? <Icon name="eyeoff" size={14} color={c.muted} /> : null}
      </SlideLine>
    </View>
  );
});

const styles = StyleSheet.create({
  page: { flex: 1 },
  // Its last part, the slides' places, stands over the slides themselves.
  head: { zIndex: 1 },
  first: { height: SPACE[6] },
  bones: { height: 0 },
  number: { fontVariant: ["tabular-nums"] },
});
