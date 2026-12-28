import { requireNativeView, requireOptionalNativeModule } from "expo";
import { StyleSheet, View, type ViewProps } from "react-native";
import { os } from "./Text";

const Keeps =
  os === "android" && requireOptionalNativeModule("EdgeGrip") ? requireNativeView<ViewProps>("EdgeGrip") : null;

/**
 * Goes in what a finger drags (a round handle, a corner of a picture being cut), and fills it. Near a side of an Android
 * screen a finger that goes inwards is the system's way back: the handle would stay where it is and the page close. The
 * system leaves this alone, up to 200 points of each side. `reach`: how far past it a finger takes it from. Nothing on
 * the iPhone, whose way back is the page's own to give up.
 */
export function EdgeGrip({ reach = 0 }: { reach?: number }) {
  if (!Keeps) return null;
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", top: -reach, bottom: -reach, left: -reach, right: -reach }}
    >
      <Keeps style={StyleSheet.absoluteFill} />
    </View>
  );
}
