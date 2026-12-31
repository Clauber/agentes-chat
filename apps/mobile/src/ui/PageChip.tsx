import { createContext, type ReactElement, type ReactNode, useContext } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { AMONG_OTHERS, MOVES_WITH } from "./entrances";
import { PressScale } from "./PressScale";
import { PAGE_X } from "./page";
import { solidOver } from "./palette";
import { useReadableSide } from "./pane";
import { SCREEN_X, SPACE, TOUCH } from "./rhythm";
import { SideScroll } from "./SideScroll";
import { Text } from "./Text";
import { motion, useTheme } from "./theme";
import { CHROME_MAX_SCALE } from "./type-scale";
import { LEAVES, OnGlass, Rises, useDockSurface } from "./useFieldSurface";
import { useLeaving } from "./useLeaving";

/** A chip's height, and that of the one thing to do among them, a step taller. */
const CHIP = 36;
const STRONG = 40;

export interface PageChipProps {
  label: string;
  /** Before its words: a face or a mark, 22 to 24 tall. In the chip's own color when it is given as a function. */
  leading?: ReactNode | ((color: string) => ReactNode);
  /** What the page is for ("Present"), in ink: at most one of them. */
  strong?: boolean;
  /** What could be said here and wasn't, or what it is by itself: its words are paler than what was chosen. */
  quiet?: boolean;
  /** Where it leads. With none it is a fact, and answers no finger. */
  onPress?: (() => void) | undefined;
  /** What a screen reader says, when it is more than its words. */
  said?: string | undefined;
}

/** Chips that stand over what the page shows (`FloatingChips`), and whether this one stays or is on its way out. */
const Over = createContext<{ stays: boolean } | null>(null);
const STAYS = { stays: true };
const GOES = { stays: false };

/** Whether the chips here float over a drawing: there they say only what one must know of it now. */
export const useChipsFloat = () => useContext(Over) !== null;

/**
 * A fact under a page's title, or the one thing to do with what the page shows (ADR 0339): who is writing it now, when
 * it is for, "Present". They stand in a strip of one line (`PageChips`), or over a drawing (`FloatingChips`).
 */
export function PageChip(props: PageChipProps) {
  const over = useContext(Over);
  return over ? <GlassChip {...props} stays={over.stays} /> : <FlatChip {...props} />;
}

/** A chip that comes and goes, null while there is none: over a drawing it stays until its glass is gone. */
export function ChipSlot({ children }: { children: ReactElement | null }) {
  return useChipsFloat() ? <Leaves>{children}</Leaves> : children;
}

function Leaves({ children }: { children: ReactElement | null }) {
  const { reducedMotion } = useTheme();
  const all = useContext(Over) ?? STAYS;
  const { shown, leaving } = useLeaving(children, reducedMotion ? 0 : motion.fast);
  return shown ? <Over.Provider value={leaving ? GOES : all}>{shown}</Over.Provider> : null;
}

function Inside({ label, leading, color }: Pick<PageChipProps, "label" | "leading"> & { color: string }) {
  return (
    <>
      {typeof leading === "function" ? leading(color) : leading}
      <Text
        variant="cardTitle"
        numberOfLines={1}
        maxFontSizeMultiplier={CHROME_MAX_SCALE}
        style={[styles.words, { color }]}
      >
        {label}
      </Text>
    </>
  );
}

function FlatChip({ label, leading, strong = false, quiet = false, onPress, said }: PageChipProps) {
  const { colors, reducedMotion } = useTheme();
  const height = strong ? STRONG : CHIP;
  const look = [
    styles.chip,
    strong ? styles.strong : leading ? null : styles.alone,
    { height, borderRadius: height / 2, backgroundColor: strong ? colors.ink : colors.tonal },
  ];
  const inside = (
    <Inside label={label} leading={leading} color={strong ? colors.bg : quiet ? colors.muted : colors.ink} />
  );
  return (
    <Animated.View {...(reducedMotion ? null : AMONG_OTHERS)}>
      {onPress ? (
        <PressScale
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={said ?? label}
          hitSlop={slop(height)}
          {...(strong ? { ripple: { color: colors.bg } } : {})}
          style={{ borderRadius: height / 2 }}
          contentStyle={look}
        >
          {inside}
        </PressScale>
      ) : (
        <View accessible accessibilityRole="text" accessibilityLabel={said ?? label} style={look}>
          {inside}
        </View>
      )}
    </Animated.View>
  );
}

const slop = (height: number) => ({ top: (TOUCH - height) / 2, bottom: (TOUCH - height) / 2 });

/** How far over its place a chip over a drawing starts, toward the bar it stands under. */
const FROM = 6;

function GlassChip({ label, leading, onPress, said, stays }: PageChipProps & { stays: boolean }) {
  const { colors, reducedMotion } = useTheme();
  const { glass, surface, back } = useDockSurface(CHIP / 2, stays);
  const inside = <Inside label={label} leading={leading} color={colors.ink} />;
  const box = [styles.over, surface];
  const holds = (
    <>
      {back}
      {glass ? (
        <OnGlass on={stays} style={styles.chip}>
          {inside}
        </OnGlass>
      ) : (
        <View style={styles.chip}>{inside}</View>
      )}
    </>
  );
  return (
    <Animated.View
      pointerEvents={stays ? "auto" : "none"}
      layout={reducedMotion ? undefined : MOVES_WITH}
      style={glass ? null : [LEAVES, { opacity: stays ? 1 : 0 }]}
    >
      <Rises glass={glass} from={-FROM}>
        {onPress ? (
          <PressScale
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={said ?? label}
            hitSlop={slop(CHIP)}
            // On the button itself: Android cuts what is in it to its round ends, a shadow of its own never.
            style={box}
          >
            {holds}
          </PressScale>
        ) : (
          <View accessible accessibilityRole="text" accessibilityLabel={said ?? label} style={box}>
            {holds}
          </View>
        )}
      </Rises>
    </Animated.View>
  );
}

/** What a chip's fill reads as on its page, as one solid color: what parts faces that stand one over the other on it. */
export function useChipGround(): string {
  const { colors } = useTheme();
  const floats = useChipsFloat();
  return floats ? colors.glassSolid : solidOver(colors.tonal, colors.bg);
}

/**
 * The chips under a page's title: one line whatever they hold, running to the page's edges, and as tall from the start
 * as with the tallest of them, so what stands under it keeps its place as people come and go. `wide`: from the page's
 * own edge on a large screen too.
 */
export function PageChips({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const readable = useReadableSide();
  const side = wide ? PAGE_X : PAGE_X + readable;
  return (
    <SideScroll keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: side }}>
      <LayoutAnimationConfig skipEntering>
        <View collapsable={false} style={[styles.strip, styles.tallest]}>
          {children}
        </View>
      </LayoutAnimationConfig>
    </SideScroll>
  );
}

/**
 * The same over a drawing that runs to the screen's edges, `top` from its own: each chip on a glass of its own, and the
 * drawing under a finger everywhere but on them. More of them than fit go sideways. `on`: off, they make room for what
 * one does with the drawing there, and come back after it.
 */
export function FloatingChips({ children, top, on = true }: { children: ReactNode; top: number; on?: boolean }) {
  return (
    <View pointerEvents="box-none" style={[styles.floats, { top: top - SHADOW }]}>
      <SideScroll
        fade={null}
        alwaysBounceHorizontal={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={styles.floating}
      >
        <LayoutAnimationConfig skipEntering>
          <View collapsable={false} style={styles.strip}>
            <Over.Provider value={on ? STAYS : GOES}>{children}</Over.Provider>
          </View>
        </LayoutAnimationConfig>
      </SideScroll>
    </View>
  );
}

/** What the strip keeps over and under chips that float, which it would cut their shadow at. */
const SHADOW = SPACE[3];

const styles = StyleSheet.create({
  chip: {
    height: CHIP,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: SPACE[2],
    paddingStart: SPACE[2],
    paddingEnd: SPACE[3],
    borderCurve: "continuous",
  },
  strong: { paddingHorizontal: SPACE[4] },
  // Words with no mark before them, as far from one end as from the other.
  alone: { paddingStart: SPACE[3] },
  words: { fontWeight: "500" },
  over: { height: CHIP, borderRadius: CHIP / 2, borderCurve: "continuous" },
  strip: { flexDirection: "row", alignItems: "center", gap: SPACE[2] },
  tallest: { minHeight: STRONG },
  // As wide as what it holds, up to the screen: what is beside it is the drawing's.
  floats: { position: "absolute", left: 0, right: 0, flexDirection: "row" },
  floating: { paddingHorizontal: SCREEN_X, paddingVertical: SHADOW },
});
