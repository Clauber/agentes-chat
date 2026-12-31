import { type LiveRoom, useLivePeers } from "@agenteschat/client";
import { readableOn } from "@agenteschat/live";
import { richText } from "@agenteschat/live/rich";
import { type ElementView, type SlideView as SlideData, type ThemeId, themeOf } from "@agenteschat/live/slides";
import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { Pressable, useTheme } from "@/ui";
import { Face } from "../../shared/Face";
import { usePeerLook } from "../shared/peers";
import { type Hands, partActs } from "./acts";
import { type ElementFrame, elementFrame, holdsText, partName, peerSelections, slideScale, touchSlop } from "./logic";
import { lineCorners } from "./SlidePaper";

/** The line around a part of a slide, and how far out of it it stands. */
const LINE = 2;
/** Whoever is on a part, over its corner. */
const FACE = 18;
/** The least of a part a finger and a screen reader find. */
const LEAST = 1;

/**
 * What stands on the slide in sight as a finger finds it (ADR 0196 §9): a tap and a hold on each part, by its name and
 * words for who listens, the one in one's hands outlined, and those in the others' with their faces. Beside them all is
 * the slide itself (`name`): a tap there lets go of what is in one's hands. It stands over the drawing, in the slide's
 * own box.
 */
export const SlideParts = memo(function SlideParts({
  slide,
  name: slideName,
  theme,
  width,
  room,
  taken,
  edits,
  asks,
  onTap,
  onHold,
  onBeside,
  onSlide,
}: Hands & {
  slide: SlideData;
  name: string;
  theme: ThemeId;
  width: number;
  room: LiveRoom | null;
  /** The one in this person's hands. */
  taken: string | null;
  onTap: (el: ElementView) => void;
  onHold: (el: ElementView) => void;
  onBeside: () => void;
  /** The slide itself is held. */
  onSlide: (slide: SlideData) => void;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const k = slideScale(width);
  const { elements } = slide;
  const mine = elements.find((el) => el.id === taken);
  // What reads on the slide's own color: a dark slide stands on a white page too.
  const paper = typeof slide.bg === "string" ? slide.bg : themeOf(theme).colors.bg;
  const ink = readableOn(paper, [c.ink, c.bg]);
  return (
    <>
      <Pressable
        onPress={onBeside}
        onLongPress={() => onSlide(slide)}
        accessibilityLabel={slideName}
        accessibilityActions={[{ name: "menu", label: t("common.more") }]}
        onAccessibilityAction={() => onSlide(slide)}
        style={StyleSheet.absoluteFill}
      />
      {elements.map((el, at) => {
        const acts = partActs(el, { at, count: elements.length, edits, asks });
        // Nothing may be done to it: a finger goes through to what is under it.
        if (acts.length === 0) return null;
        const frame = elementFrame(el, k);
        const name = t(partName(el));
        const words = el.text ? richText(el.text).trim() : "";
        return (
          <Pressable
            key={el.id}
            onPress={() => onTap(el)}
            onLongPress={() => onHold(el)}
            hitSlop={touchSlop(frame)}
            accessibilityRole={edits ? "button" : "text"}
            accessibilityLabel={words ? `${name}: ${words}` : name}
            accessibilityHint={edits && holdsText(el) ? t("mobile.live.slides.editHint") : undefined}
            accessibilityActions={[{ name: "menu", label: t("common.more") }]}
            onAccessibilityAction={() => onHold(el)}
            style={boxOf(frame)}
          />
        );
      })}
      {mine ? <View pointerEvents="none" style={[lineOf(elementFrame(mine, k), width), { borderColor: ink }]} /> : null}
      <Others room={room} slide={slide} width={width} />
    </>
  );
});

/** Where a part stands on the slide, and what stands `out` of it all around. */
const boxOf = ({ left, top, width, height, rot }: ElementFrame, out = 0): ViewStyle => ({
  position: "absolute",
  left: left - out,
  top: top - out,
  width: Math.max(LEAST, width) + out * 2,
  height: Math.max(LEAST, height) + out * 2,
  ...(rot ? { transform: [{ rotate: `${rot}deg` }] } : null),
});
/** The line around a part of a slide this wide. */
const lineOf = (frame: ElementFrame, slide: number): ViewStyle => ({
  ...boxOf(frame, LINE),
  ...lineCorners(frame, slide, LINE),
  borderWidth: LINE,
  borderCurve: "continuous",
});

/** What everyone else has in their hands, in their color, with their face over its corner. */
function Others({ room, slide: { id, elements }, width }: { room: LiveRoom | null; slide: SlideData; width: number }) {
  const { colors: c } = useTheme();
  const k = slideScale(width);
  const look = usePeerLook();
  const peers = useLivePeers(room);
  const theirs = useMemo(() => peerSelections(peers, id), [peers, id]);
  return theirs.flatMap(({ peer: { clientId, user }, ids }) =>
    elements
      .filter((el) => ids.includes(el.id))
      .map((el, i) => (
        <View
          key={`${clientId}:${el.id}`}
          pointerEvents="none"
          style={[lineOf(elementFrame(el, k), width), { borderColor: look(user).tint }]}
        >
          {i === 0 ? (
            <View style={[styles.face, { backgroundColor: c.bg }]}>
              <Face who={{ type: user.kind, id: user.id }} size={FACE} live={false} />
            </View>
          ) : null}
        </View>
      )),
  );
}

const styles = StyleSheet.create({
  face: { position: "absolute", right: -FACE / 2, top: -FACE / 2, borderRadius: FACE / 3, overflow: "hidden" },
});
