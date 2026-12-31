import { type ReactNode, useMemo } from "react";
import { Platform, StyleSheet } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFootRide } from "./Dock";
import { DOCK, footGround, footOver } from "./dock-shape";
import { usePane, useReadableSide } from "./pane";
import { FootGround } from "./TabFoot";
import { os } from "./Text";
import { ToastAnchorInView } from "./Toast";
import { useFoldRoom } from "./TwoPane";
import { useTheme } from "./theme";
import { LEAVES } from "./useFieldSurface";

/**
 * A page's one action (ADR 0339), its ink button at the page's foot: where its glass would stand (`Dock`), between the
 * same sides, over what scrolls dissolving into the page's color. No bar and no line under it. It rides the keyboard of
 * the page's fields, over the ‹ › a form's keyboard carries on iOS (`bar`, how tall those are). `onHeight`: how tall it
 * came out, for the page to end clear of it (`dockRoom`). `aside`: a glass has its place for now (what is in one's
 * hands), and the button is out of sight and of reach until that one leaves.
 */
export function PageFoot({
  bar = 0,
  height,
  onHeight,
  aside = false,
  children,
}: {
  bar?: number;
  height: number;
  onHeight: (height: number) => void;
  aside?: boolean;
  children: ReactNode;
}) {
  const { colors, reducedMotion } = useTheme();
  const insets = useSafeAreaInsets();
  const below = usePane()?.below ?? 0;
  const side = DOCK.side + useReadableSide();
  const fold = useFoldRoom();
  const rest = footOver(os, insets.bottom);
  const lift = useFootRide(rest, below, bar);
  const rides = useAnimatedStyle(() => ({ transform: [{ translateY: -lift.get() }] }), [lift]);
  const ground = useMemo(() => ({ lift, ground: footGround(rest + height, false) }), [lift, rest, height]);
  return (
    <>
      <FootGround bar={ground} color={colors.bg} />
      <Animated.View
        onLayout={(e) => onHeight(Math.round(e.nativeEvent.layout.height))}
        style={[styles.foot, { bottom: rest, left: side + (fold?.left ?? 0), right: side + (fold?.right ?? 0) }, rides]}
      >
        <Animated.View
          collapsable={false}
          pointerEvents={aside ? "none" : "auto"}
          accessibilityElementsHidden={aside}
          importantForAccessibility={aside ? "no-hide-descendants" : "auto"}
          style={[reducedMotion ? null : LEAVES, { opacity: aside ? 0 : 1 }]}
        >
          {children}
        </Animated.View>
      </Animated.View>
      {Platform.OS === "android" && !aside ? (
        <ToastAnchorInView height={rest + height} ridesKeyboard keyboardLift={rest - DOCK.keys.gap + below} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ foot: { position: "absolute" } });
