import { type ReactNode, useMemo } from "react";
import { Platform, StyleSheet, View } from "react-native";
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { progress } from "@/lib/parallax";
import {
  type HeaderAction,
  haptics,
  InlineIcon,
  PAGE_X,
  PageChips,
  PressScale,
  Text,
  useReducedMotion,
  useTheme,
} from "@/ui";
import { useReadableSide } from "@/ui/area";
import { BarGround, GROUND_IN } from "@/ui/BarFade";
import { BAR_MAX_SCALE, CoverBarBackdrop, useCoverScroll } from "@/ui/cover";
import { chatScrollAnchor } from "@/ui/EdgeBlur";
import { SPACE } from "@/ui/rhythm";
import { type HeaderWordAction, PushedHeader } from "./parts";
import { usePageBar } from "./usePageBar";

const IOS = Platform.OS === "ios";
/** Under the bar, over the title. */
const TOP = SPACE[2];
/** The last points of the title's way under the bar, over which the bar takes it: before them it is still read there. */
const TAKES = 12;
/** How far under its place it comes from. */
const FROM_UNDER = 6;
/** Over how many points Android's bar takes its ground, once something is under it. */
const GROUND = 12;
/** How long before a cover has gone from under the bar its ground starts to come. */
const COVER_LEFT = 24;
/** How far a page that opens with an art this tall (`cover`) goes before the ground of its bar comes in over it. */
export const groundComes = (cover: number, covers: number) => Math.max(0, cover - covers - COVER_LEFT);

/** What the parts of a page share: the title among its words, and the bar that says it once that one is gone. */
export interface Paper {
  /** How far the page is scrolled, in points from its top. */
  y: SharedValue<number>;
  /** Where the bar ends: the content starts at the screen's own top, under it. */
  bar: number;
  /**
   * How much of the page the bar covers once it says the title: as far down as `bar`, but on an iPhone Duo, whose bar
   * has the large title on its own line (`pageBarLines`). A page that says it there from the start begins after this.
   */
  covers: number;
  /** How far the page goes for its title to be under the bar whole. 0 until it is laid out. */
  gone: SharedValue<number>;
}

/**
 * A page (ADR 0339): the way back and at most two buttons over it, its title large among its own words with its facts
 * under it (`PaperHead`), said small in the bar once it went under it (`PaperBar`), and one glass at its foot (`Dock`).
 * What it holds scrolls its own way (a page's words, a list, a grid), so these are its parts: the scroll view takes
 * `onScroll` and starts with the head, the bar and the glass stand after it. `moved`: how far it went, for one that
 * scrolls by a camera of its own.
 */
export function usePaper(moved?: SharedValue<number>) {
  const { bar, covers } = usePageBar();
  const scrolled = useCoverScroll();
  const { onScroll } = scrolled;
  const y = moved ?? scrolled.y;
  const gone = useSharedValue(0);
  const paper = useMemo<Paper>(() => ({ y, bar, covers, gone }), [y, bar, covers, gone]);
  return { paper, onScroll };
}

/** A title that names one of several (a board among the workspace's): a press on it lists them. */
export interface TitleSwitch {
  /** What the press does, said after the title. */
  label: string;
  onPress: () => void;
}

/**
 * The page's title and its facts (`PageChip`), at the top of what scrolls. `line`: whose it is or where it stands, in
 * one quiet line under the title. `switcher`: the title names one of several, with a chevron at its end. `wide`: what
 * is under it runs from one side of a large screen to the other (a grid), and so it starts at the page's own edge there
 * too.
 */
export function PaperHead({
  paper,
  title,
  line,
  switcher,
  chips,
  wide = false,
}: {
  paper: Paper;
  title: string;
  line?: string | undefined;
  switcher?: TitleSwitch | undefined;
  chips?: ReactNode;
  wide?: boolean;
}) {
  const { colors } = useTheme();
  const readable = useReadableSide();
  const side = wide ? PAGE_X : PAGE_X + readable;
  const { bar, covers, gone } = paper;
  return (
    <View style={{ paddingTop: bar + TOP }}>
      <PaperAnchor />
      <View
        style={{ paddingHorizontal: side }}
        // On the bar's own line (`covers`) it goes under the ground the bar takes, and the small one comes only after
        // that: one over the other, neither could be read.
        onLayout={({ nativeEvent: { layout } }) =>
          gone.set(Math.max(GROUND_IN + TAKES, layout.y + layout.height - covers))
        }
      >
        {switcher ? (
          <PressScale
            haptic={false}
            fill={false}
            onPress={() => {
              haptics.selection();
              switcher.onPress();
            }}
            accessibilityRole="button"
            accessibilityLabel={`${title}, ${switcher.label}`}
            style={styles.switcher}
          >
            <Text variant="display2">
              {title}
              <InlineIcon name="chev" variant="display2" color={colors.muted} after />
            </Text>
          </PressScale>
        ) : (
          <Text variant="display2" accessibilityRole="header">
            {title}
          </Text>
        )}
      </View>
      {line ? (
        <Text variant="small" tone="muted" style={[styles.line, { paddingHorizontal: side }]}>
          {line}
        </Text>
      ) : null}
      {chips ? (
        <View style={styles.chips}>
          <PageChips wide={wide}>{chips}</PageChips>
        </View>
      ) : null}
    </View>
  );
}

/**
 * iOS 26: the page's bar stands on its own ground (`BarGround`) and not on the system's, which this keeps off. In what
 * scrolls: the head has it, and a page with none (`always`) places it there itself.
 */
export const PaperAnchor = () => chatScrollAnchor;

/** What a page's bar holds at its end (`PushedHeader`): its buttons, the word that saves it, a view of its own. */
export interface PaperBarEnd {
  actions?: HeaderAction[] | undefined;
  action?: HeaderWordAction | undefined;
  /** In place of `actions`: a face, a spinner. */
  right?: ReactNode;
}

/**
 * The page's bar: the way back, its buttons, its title once the large one is under it, and the ground it takes when
 * something scrolls there. `always`: a page whose content has no title of its own (a drawing that runs to the screen's
 * edges) says it here from the start. `joined`: what stands right under the bar stays there (a sheet's names and
 * letters), so on Android too the bar is on the page's own color, and not on the tone that parts it from what goes under.
 * `cover`: the page opens with an art this tall, up behind the bar, which stays clear until the art has gone from there.
 */
export function PaperBar({
  paper,
  title,
  actions,
  action,
  right,
  always = false,
  joined = false,
  cover = 0,
}: {
  paper: Paper;
  title: string;
  always?: boolean;
  joined?: boolean;
  cover?: number;
} & PaperBarEnd) {
  const { colors } = useTheme();
  const { row, start, end: endRoom } = usePageBar();
  const reduced = useReducedMotion();
  const { y, covers, gone } = paper;
  const said = useAnimatedStyle(() => {
    const end = gone.get();
    const k = always ? 1 : end > 0 ? progress(y.get(), end - TAKES, end) : 0;
    return { opacity: k, transform: [{ translateY: reduced ? 0 : (1 - k) * FROM_UNDER }] };
  }, [y, gone, always, reduced]);
  const end = endRoom((actions?.length ?? 0) + (right ? 1 : 0), action?.label);
  const from = groundComes(cover, covers);
  return (
    <>
      {IOS || joined ? (
        <BarGround y={y} bar={covers} color={colors.bg} from={from} />
      ) : (
        <CoverBarBackdrop y={y} from={from} to={from + GROUND} height={covers} />
      )}
      <Animated.View
        pointerEvents="none"
        // Said once, by the large title. On a page with none, here.
        accessibilityElementsHidden={!always}
        importantForAccessibility={always ? "auto" : "no-hide-descendants"}
        style={[styles.small, row, said]}
      >
        <View style={IOS ? [styles.before, { minWidth: start, width: end }] : { width: start }} />
        <Text
          variant="title"
          numberOfLines={1}
          maxFontSizeMultiplier={BAR_MAX_SCALE}
          {...(always ? { accessibilityRole: "header" as const } : {})}
          style={styles.words}
        >
          {title}
        </Text>
        <View style={[styles.after, { width: end }]} />
      </Animated.View>
      <PushedHeader
        name={title}
        plate
        solid={false}
        right={right}
        {...(actions ? { actions } : {})}
        {...(action ? { action } : {})}
      />
    </>
  );
}

const styles = StyleSheet.create({
  // As wide as its words, so what is pressed is what is read.
  switcher: { alignSelf: "flex-start", maxWidth: "100%" },
  line: { marginTop: SPACE[1] },
  chips: { marginTop: SPACE[4] },
  small: { position: "absolute", left: 0, right: 0, flexDirection: "row", alignItems: "center" },
  // On the iPhone the title stands in the bar's middle while it fits there, then gives up the room before it first. As
  // widths: React Native keeps the first `flexBasis` a mounted view had, and a page's buttons come once its file is read.
  before: { flexGrow: 1, flexShrink: 1000 },
  words: { flexShrink: 1 },
  after: { flexGrow: 1, flexShrink: 0 },
});
