import { type ReactElement, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  LayoutAnimationConfig,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { haptics, Icon, type IconName, PageChip, type PageChipProps, useTheme } from "@/ui";
import { MOVES_WITH } from "@/ui/entrances";
import { dockFill } from "@/ui/field-surface";
import { SPACE } from "@/ui/rhythm";
import { SideScroll } from "@/ui/SideScroll";
import { StartPullContext } from "@/ui/start-pull";
import { GlassSend } from "../shared/AskGlass";
import type { pickOne } from "../shared/PickerSheet";
import type { Reading } from "./read";
import type { WriteBase, WritePicks } from "./write";

/** What was made of the words: said at once, while it is on its way. */
export interface Made {
  /** "Task created", and under it what it is. */
  words: string;
  sub: string | null;
  /** The way to it, once it is there. It fails when it couldn't be made. */
  went: Promise<() => void>;
}

/** What each kind of thing draws under the words (`TaskWrite`), over what they say and what was picked. */
export interface WriteParts {
  words: string;
  reading: Reading;
  /** The picks that stand (`standing`). */
  picks: WritePicks;
  base: WriteBase;
  pick: (patch: WritePicks) => void;
  /** Asks something of the person, and gives the keyboard back after it: `pickOne`, or one who asks by itself. */
  ask: typeof pickOne;
  holds: <T>(asks: () => Promise<T>) => Promise<T>;
  /** Goes on in its whole form, at the address this answers. */
  onWhole: (at: () => string) => void;
  /** Makes it, null while there is nothing to make: the Return of the keyboard does the same. */
  makes: RefObject<(() => Made) | null>;
  onMake: () => void;
}

/** One thing to say of what is being written, and what it is now. */
export interface WriteChip extends Pick<PageChipProps, "label" | "quiet"> {
  key: string;
  /** Whose it is, or the mark of what it says. */
  leading: IconName | ReactElement;
  /**
   * What it says ("Due date"), or the whole form "More options" goes on in, on a page that may have a "More options" of
   * its own. A screen reader hears it after the words, unless they are just that.
   */
  name?: string;
  onPress: () => void;
  /** What the words say of it, null for nothing: the chip answers the letter that changed it. */
  told?: string | null;
}

/** A chip's mark, and a face or a logo in its place. */
const MARK = 18;
export const CHIP_FACE = 22;
/** From how small a chip pops once the words say something of it. */
const POPS_FROM = 0.86;
/** The glass's own edge, which the strip runs to. */
const EDGE = SPACE[3];

/**
 * Under the words, what they make: a chip for each thing there is to say of it, what was understood in ink and the rest
 * paler, all of them a touch from being another; and at the end what makes it.
 */
export function WriteFoot({
  chips,
  make,
  makes,
  onMake,
}: {
  chips: readonly WriteChip[];
  make: (() => Made) | null;
} & Pick<WriteParts, "makes" | "onMake">) {
  const { colors, fieldEdges } = useTheme();
  useLayoutEffect(() => {
    makes.current = make;
  });
  // The chip the words last changed is brought into sight, where it is once it holds what they say.
  const places = useRef(new Map<string, { x: number; width: number }>());
  const lit = useRef<string | null>(null);
  const [reveal, setReveal] = useState<{ x: number; width: number }>();
  const onLit = useCallback((key: string) => {
    lit.current = key;
    const at = places.current.get(key);
    if (at) setReveal({ ...at });
  }, []);
  const onPlace = useCallback((key: string, x: number, width: number) => {
    const at = { x: x + EDGE, width };
    places.current.set(key, at);
    if (lit.current === key) setReveal(at);
  }, []);
  return (
    <View style={styles.foot}>
      {/* The strip keeps every drag: a pull there is nobody's (`features/menu`). */}
      <StartPullContext value={null}>
        <SideScroll
          fade={dockFill(colors, fieldEdges)}
          reveal={reveal}
          keyboardShouldPersistTaps="always"
          alwaysBounceHorizontal={false}
          style={styles.strip}
          contentContainerStyle={styles.chips}
        >
          <LayoutAnimationConfig skipEntering>
            <View collapsable={false} style={styles.row}>
              {chips.map(({ key, ...chip }) => (
                <Lit key={key} id={key} chip={chip} onLit={onLit} onPlace={onPlace} />
              ))}
            </View>
          </LayoutAnimationConfig>
        </SideScroll>
      </StartPullContext>
      <GlassSend ready={make !== null} onPress={onMake} />
    </View>
  );
}

/** A chip that answers the words as they say something of it: a tick, and it pops into its new self. */
function Lit({
  id,
  chip: { label, quiet = false, leading, name, onPress, told = null },
  onLit,
  onPlace,
}: {
  id: string;
  chip: Omit<WriteChip, "key">;
  onLit: (key: string) => void;
  onPlace: (key: string, x: number, width: number) => void;
}) {
  const { motion, reducedMotion } = useTheme();
  const scale = useSharedValue(1);
  const last = useRef(told);
  useEffect(() => {
    if (told === last.current) return;
    last.current = told;
    if (told === null) return;
    haptics.selection();
    onLit(id);
    if (!reducedMotion) scale.set(withSequence(withTiming(POPS_FROM, { duration: 0 }), withSpring(1, motion.bounce)));
  }, [told, id, onLit, reducedMotion, scale, motion]);
  const pops = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <Animated.View
      layout={reducedMotion ? undefined : MOVES_WITH}
      onLayout={({ nativeEvent: { layout } }) => onPlace(id, layout.x, layout.width)}
      style={pops}
    >
      <PageChip
        label={label}
        quiet={quiet}
        leading={typeof leading === "string" ? (color) => <Icon name={leading} size={MARK} color={color} /> : leading}
        said={name && name !== label ? `${label}, ${name}` : label}
        onPress={onPress}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // A finger's target is taller than a chip, and the strip cuts what is past it.
  foot: { flexDirection: "row", alignItems: "center", gap: SPACE[2], marginStart: -EDGE, marginVertical: -SPACE[1] },
  strip: { flex: 1 },
  chips: { paddingStart: EDGE, paddingEnd: SPACE[2], paddingVertical: SPACE[1] },
  row: { flexDirection: "row", alignItems: "center", gap: SPACE[2] },
});
