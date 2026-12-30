import { GlassView } from "expo-glass-effect";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Keyframe,
  LayoutAnimationConfig,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { FADE_OUT } from "./entrances";
import { DOCK_VEIL, dockFill, dockSurface } from "./field-surface";
import { comingGlass, useShown } from "./Glass";
import { motion, useTheme } from "./theme";
import { OnGlass } from "./useFieldSurface";

const AnimatedGlass = Animated.createAnimatedComponent(GlassView);

/** From one shape to the next. */
const MORPHS = { duration: 400, dampingRatio: 0.88 } as const;
/** The same shape a line taller, as one writes. */
const GROWS = { duration: motion.fast, easing: motion.easeOut } as const;
/** What a shape says waits for what the last one said to be nearly gone, so two lines are never read one over the other. */
const SAYS = new Keyframe({ 0: { opacity: 0 }, 100: { opacity: 1, easing: motion.easeOut } })
  .duration(motion.base)
  .delay(60);

/** The ground its words get and lose as it turns into a shape that has one, or into one that has none. */
const VEILS = { transitionProperty: "opacity" as const, transitionDuration: motion.base };

/** Where the glass stands, from the edges of what holds it, and how round its corners are. */
export interface GlassBox {
  left: number;
  right: number;
  bottom: number;
  height: number;
  corner: number;
}

/**
 * One glass that turns from a shape into the next where it stands (ADR 0339), what it says changing as it goes: the
 * foot of a page (`Dock`), the search's field at the tabs' foot and what grows from it. Under the same `name` it only
 * grows with what it holds, under another it turns into that one. What it holds is laid out once, at the shape's own
 * size and from its foot up, whatever the glass measures on its way to it.
 *
 * On iOS 26 it is the system's Liquid Glass (`glass`), elsewhere the search's field's lifted fill. `on` and `there` as
 * `Glass`'s: what comes and goes, and what a screen opened with. `veiled`: its words have a ground (`dockVeil`), over a
 * drawing, or where a good many of them are written and read over a page's own.
 */
export function GlassShape({
  name,
  box: to,
  width,
  glass,
  on = true,
  there = true,
  veiled = false,
  children,
}: {
  name: string;
  box: GlassBox;
  /** How wide what holds it is. */
  width: number;
  glass: boolean;
  on?: boolean;
  there?: boolean;
  veiled?: boolean;
  /** Null: only the glass, under something else that stands on it. */
  children: ReactNode;
}) {
  const { colors, fieldEdges, scheme, reducedMotion } = useTheme();
  const box = useBox(to, name);
  const placed = useAnimatedStyle(() => ({
    left: box.left.get(),
    right: box.right.get(),
    bottom: box.bottom.get(),
    height: box.height.get(),
    borderRadius: box.corner.get(),
  }));
  const corners = useAnimatedStyle(() => ({ borderRadius: box.corner.get() }));
  const shown = useShown(on, there);
  // A glass that came with its page has no way in, only a way out.
  const [goes, setGoes] = useState(!there);
  if (!on && !goes) setGoes(true);
  return (
    <Animated.View style={[styles.box, glass ? null : dockSurface(colors, fieldEdges), placed]}>
      {glass ? (
        <AnimatedGlass
          glassEffectStyle={goes ? comingGlass(shown, reducedMotion) : "regular"}
          // What stands on it draws its own presses.
          isInteractive={false}
          colorScheme={scheme}
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.glass, corners]}
        />
      ) : null}
      <OnGlass on={on || !glass} there={there || !glass} style={StyleSheet.absoluteFill}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.clip, corners]}>
          {glass ? (
            <Animated.View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: dockFill(colors, fieldEdges), opacity: veiled ? DOCK_VEIL : 0 },
                reducedMotion ? null : VEILS,
              ]}
            />
          ) : null}
          <LayoutAnimationConfig skipEntering>
            <View collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
              {children === null ? null : (
                <Animated.View
                  key={name}
                  entering={reducedMotion ? undefined : SAYS}
                  exiting={reducedMotion ? undefined : FADE_OUT}
                  pointerEvents="box-none"
                  style={styles.layer}
                >
                  <View style={{ width: width - to.left - to.right, height: to.height }}>{children}</View>
                </Animated.View>
              )}
            </View>
          </LayoutAnimationConfig>
        </Animated.View>
      </OnGlass>
    </Animated.View>
  );
}

/**
 * The glass on its way to `to`: a spring from one shape to the next, at once with Reduce Motion. How tall what it turns
 * into is may be known only once that is laid out: the same spring goes on to there.
 */
function useBox(to: GlassBox, name: string): Record<keyof GlassBox, SharedValue<number>> {
  const { reducedMotion } = useTheme();
  const box = {
    left: useSharedValue(to.left),
    right: useSharedValue(to.right),
    bottom: useSharedValue(to.bottom),
    height: useSharedValue(to.height),
    corner: useSharedValue(to.corner),
  };
  const last = useRef({ name, at: 0 });
  const { left, right, bottom, height, corner } = box;
  useLayoutEffect(() => {
    const now = Date.now();
    if (last.current.name !== name) last.current = { name, at: now };
    const turns = now - last.current.at < MORPHS.duration;
    const go = (v: number) => (reducedMotion ? v : turns ? withSpring(v, MORPHS) : withTiming(v, GROWS));
    left.set(go(to.left));
    right.set(go(to.right));
    bottom.set(go(to.bottom));
    height.set(go(to.height));
    corner.set(go(to.corner));
  }, [name, to.left, to.right, to.bottom, to.height, to.corner, reducedMotion, left, right, bottom, height, corner]);
  return box;
}

const styles = StyleSheet.create({
  box: { position: "absolute", borderCurve: "continuous" },
  // Not clipped to its box: the shadow the system draws around its glass is what lifts it.
  glass: { borderCurve: "continuous", overflow: "visible" },
  clip: { borderCurve: "continuous", overflow: "hidden" },
  // Each shape's words stand where they will be from the start, and the glass opens over them.
  layer: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "flex-end" },
});
