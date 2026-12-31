import type { CanvasPreview } from "@agenteschat/live/canvas";
import type { ImageSource } from "expo-image";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { usePulse } from "@/ui";
import { HOLDER } from "../shared/holder";
import { BoardThings } from "./BoardThings";
import { laidFor } from "./board";
import { bonesOf } from "./bones";
import { useWorld } from "./Placed";
import { frameOf, type PlaneCamera } from "./plane-camera";

/** A canvas as it opens: what the server says of it, breathing, where each thing will be. */
export function CanvasBones({
  preview,
  camera,
  picture,
}: {
  preview: CanvasPreview;
  camera: PlaneCamera;
  picture: (asset: string) => ImageSource;
}) {
  const pulse = usePulse();
  const world = useWorld(camera);
  const view = useMemo(() => bonesOf(preview), [preview]);
  const [laid] = useState(() => laidFor(null, camera.cam.get(), camera.rest.get(), frameOf(camera)));
  return (
    <Animated.View pointerEvents="none" style={[styles.fill, pulse]}>
      <Animated.View style={[HOLDER, world]}>
        <View collapsable={false} style={HOLDER}>
          <BoardThings view={view} laid={laid} picture={picture} />
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, overflow: "hidden" },
});
