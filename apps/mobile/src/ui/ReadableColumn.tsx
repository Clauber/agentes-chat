import type { ReactNode } from "react";
import { View, type ViewStyle } from "react-native";
import Animated, { type AnimatedStyle } from "react-native-reanimated";
import { useReadableSide } from "./area";

/**
 * A screen's content in the readable column: its own paddings inside, the margins of a large screen around it (none on
 * a phone). Art that runs edge to edge (a cover's sky) stays outside it. `moves`: it all moves by that style, always or
 * never.
 */
export function ReadableColumn({ children, moves }: { children?: ReactNode; moves?: AnimatedStyle<ViewStyle> }) {
  const side = { paddingHorizontal: useReadableSide() };
  return moves ? <Animated.View style={[side, moves]}>{children}</Animated.View> : <View style={side}>{children}</View>;
}
