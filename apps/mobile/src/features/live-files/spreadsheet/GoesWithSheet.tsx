import type { ReactNode } from "react";
import { View, type ViewStyle } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useLatest } from "../../shared/parts";
import { catches, comesBack, drags, letsGo, type SheetCamera, useRides } from "./sheet-camera";

/**
 * A part of a sheet's page that goes up with its rows (ADR 0339): the title over it, its names. A finger that goes up or
 * down on it takes the sheet along as if on its cells; one that goes sideways is the part's own.
 */
export function GoesWithSheet({
  camera,
  onMoved,
  style,
  children,
}: {
  camera: SheetCamera;
  /** The person moved the view themselves. */
  onMoved: () => void;
  style?: ViewStyle;
  children: ReactNode;
}) {
  const moved = useLatest(onMoved);
  const went = useSharedValue(false);
  const drag = usePanGesture({
    activeOffsetY: [-8, 8],
    failOffsetX: [-12, 12],
    onBegin: () => {
      "worklet";
      went.set(false);
      catches(camera);
    },
    onActivate: () => {
      "worklet";
      went.set(true);
      scheduleOnRN(moved);
    },
    onUpdate: (e) => {
      "worklet";
      drags(camera, 0, e.changeY);
    },
    onDeactivate: (e) => {
      "worklet";
      letsGo(camera, 0, e.canceled ? 0 : e.velocityY);
    },
    onFinalize: () => {
      "worklet";
      if (!went.get()) comesBack(camera);
    },
  });
  const rides = useRides(camera);
  return (
    // The view that hears the finger goes up as well: on Android nothing answers a press past its parent's own box, which
    // is where a part would be that went up alone.
    <Animated.View style={[style, rides]}>
      <GestureDetector gesture={drag}>
        <View collapsable={false}>{children}</View>
      </GestureDetector>
    </Animated.View>
  );
}
