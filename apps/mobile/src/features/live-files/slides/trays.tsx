import type { LiveRoom } from "@agenteschat/client";
import {
  LAYOUTS,
  type LayoutSlot,
  type SlideView as SlideData,
  type SlideLayout,
  type SlideTheme,
  THEME_IDS,
  type ThemeId,
  themeOf,
} from "@agenteschat/live/slides";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { haptics, Icon, PressScale, SHEET_X, SheetTitle, Shelf, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { holdsText, LAYOUT_CHOICES, layoutKey, richEmpty, slideHeight, slideScale } from "./logic";
import { RING_OUT, SlidePaper, SlideRing, useSlideFrame } from "./SlidePaper";
import { type PictureOf, SlideFontsContext } from "./SlideView";
import { useDeck } from "./useDeck";

/*
 * What a presentation's looks are chosen from, over it (ADR 0196 §9, ADR 0339): small slides, three to a row, each drawn
 * as it would be. A slide's layout and the presentation's theme are worn at once, so the tray stays for trying others.
 */

const ACROSS = 3;
const GAP = SPACE[3];
/** What a tray keeps from the screen's sides, and the widest screen it fills: on a larger one it is narrower. */
const TRAY_SIDE = SPACE[2];
const WIDEST = 480;

/** How wide a small slide of a tray is. */
function useTile(): number {
  const { width } = useWindowDimensions();
  return Math.floor((Math.min(width, WIDEST) - (TRAY_SIDE + SHEET_X) * 2 - GAP * (ACROSS - 1)) / ACROSS);
}

/**
 * The layouts of a slide. `slide`: the one that changes, its own checked; with none, they are for a new slide.
 */
export function LayoutTray({
  room,
  slide = null,
  onPick,
}: {
  room: LiveRoom;
  slide?: string | null;
  onPick: (layout: SlideLayout) => void;
}) {
  const { t } = useTranslation();
  const deck = useDeck(room);
  const tile = useTile();
  const now = deck.slides.find((s) => s.id === slide)?.layout;
  const title = t(slide ? "live.slides.layout.label" : "live.slides.tools.newSlide");
  return (
    <>
      <SheetTitle title={title} />
      <Choices label={title} tile={tile} one={slide !== null}>
        {LAYOUT_CHOICES.map((layout) => (
          <Choice
            key={layout}
            label={t(`live.slides.layouts.${layoutKey(layout)}`)}
            on={slide ? layout === now : undefined}
            tile={tile}
            onPress={() => onPick(layout)}
          >
            <LayoutSketch layout={layout} theme={themeOf(deck.theme)} width={tile} />
          </Choice>
        ))}
      </Choices>
    </>
  );
}

/** The themes, each on the presentation's own first words. */
export function ThemeTray({
  room,
  picture,
  onPick,
}: {
  room: LiveRoom;
  picture: PictureOf;
  onPick: (theme: ThemeId) => void;
}) {
  const { t } = useTranslation();
  const { theme, fonts, slides } = useDeck(room);
  const tile = useTile();
  const cover = slides.find((s) => !s.hidden && s.elements.some((el) => holdsText(el) && !richEmpty(el.text)));
  const title = t("live.slides.theme.label");
  return (
    <SlideFontsContext.Provider value={fonts}>
      <SheetTitle title={title} />
      <Choices label={title} tile={tile} one>
        {THEME_IDS.map((id) => {
          const name = t(`live.slides.themes.${id}`);
          return (
            <Choice key={id} label={name} on={id === theme} tile={tile} onPress={() => onPick(id)}>
              <SlidePaper slide={cover ?? saying(name)} theme={id} width={tile} picture={picture} mode="thumb" />
            </Choice>
          );
        })}
      </Choices>
    </SlideFontsContext.Provider>
  );
}

/** A slide that says only this, for a presentation with no words yet. */
const saying = (words: string): Pick<SlideData, "elements"> => ({
  elements: [
    {
      id: "says",
      type: "text",
      role: "title",
      ...{ x: 160, y: 370, w: 1600, h: 340, z: "a" },
      style: { size: 240, align: "center", valign: "middle" },
      text: [{ runs: [{ text: words }] }],
    },
  ],
});

/** `one`: one of them is worn now; otherwise each of them does something. */
function Choices({ label, tile, one, children }: { label: string; tile: number; one: boolean; children: ReactNode }) {
  return (
    <View
      {...(one ? { accessibilityRole: "radiogroup" as const, accessibilityLabel: label } : {})}
      style={styles.choices}
    >
      <Shelf tile={tile} gap={SPACE[4]} across={ACROSS}>
        {children}
      </Shelf>
    </View>
  );
}

function Choice({
  label,
  on,
  tile,
  onPress,
  children,
}: {
  label: string;
  /** Worn now, or not; undefined where nothing is worn. */
  on: boolean | undefined;
  tile: number;
  onPress: () => void;
  children: ReactNode;
}) {
  const frame = useSlideFrame(tile);
  return (
    <View style={{ width: tile }}>
      <PressScale
        to={0.95}
        // Its own tick, felt once, from here.
        haptic={false}
        onPress={() => {
          haptics.selection();
          onPress();
        }}
        accessibilityLabel={label}
        {...(on === undefined
          ? { accessibilityRole: "button" as const }
          : { accessibilityRole: "radio" as const, accessibilityState: { checked: on } })}
        hitSlop={NAME_SLOP}
        style={frame}
      >
        {children}
      </PressScale>
      {on ? <SlideRing width={tile} /> : null}
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.name}
      >
        <Text variant="footnote" tone={on ? "ink" : "muted"} numberOfLines={2} style={styles.words}>
          {label}
        </Text>
      </View>
    </View>
  );
}
/** A slide is pressed by its name too. */
const NAME_SLOP = { bottom: 28 };

/** A layout drawn as its places: lines where its texts go (a title's thick, a body's thin), a block for its picture. */
function LayoutSketch({ layout, theme, width }: { layout: SlideLayout; theme: SlideTheme; width: number }) {
  const k = slideScale(width);
  return (
    <View
      style={{ width, height: slideHeight(width), backgroundColor: theme.colors.bg }}
      accessible={false}
      aria-hidden
    >
      {LAYOUTS[layout].map((slot, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a layout's slots, in order
        <Slot key={i} slot={slot} k={k} theme={theme} />
      ))}
    </View>
  );
}

/** One place of a layout, in slide units scaled by `k`. */
function Slot({ slot, k, theme }: { slot: LayoutSlot; k: number; theme: SlideTheme }) {
  const box = { left: slot.box.x * k, top: slot.box.y * k, width: slot.box.w * k, height: slot.box.h * k };
  if (slot.type === "image")
    return (
      <View style={[styles.slot, styles.centred, box, { backgroundColor: theme.colors.surface }]}>
        <Icon name="image" size={Math.max(10, 240 * k)} color={theme.colors.muted} />
      </View>
    );
  const headline = slot.role === "title" || slot.role === "number" || slot.role === "quote";
  const color = slot.role === "number" ? theme.colors.accent : headline ? theme.colors.text : theme.colors.muted;
  const thick = (slot.role === "number" ? 200 : headline ? 80 : 36) * k;
  const lines =
    slot.role === "number" ? [0.45] : headline ? (slot.role === "quote" ? [0.9, 0.6] : [0.7]) : [0.9, 0.8, 0.55];
  return (
    <View style={[styles.slot, box, { justifyContent: headline ? "flex-end" : "flex-start", gap: thick * 0.8 }]}>
      {lines.map((w) => (
        <View
          key={w}
          style={{ width: `${w * 100}%`, height: thick, borderRadius: thick / 3, backgroundColor: color }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // The ring stands out of a slide, and a tray cuts what stands out of its page.
  choices: { paddingTop: RING_OUT },
  name: { marginTop: SPACE[2] },
  words: { textAlign: "center" },
  slot: { position: "absolute" },
  centred: { alignItems: "center", justifyContent: "center" },
});
