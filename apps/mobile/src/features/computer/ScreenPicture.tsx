import type { useDesktopPicture } from "@agenteschat/client";
import { Image } from "expo-image";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { pictureIn } from "./logic";

export type ScreenShot = NonNullable<ReturnType<typeof useDesktopPicture>>;

/** The last picture of an agent's computer, over the whole of what holds it: what is on its screen (`pictureIn`). */
export function ScreenPicture({ picture }: { picture: ScreenShot }) {
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  // One source per picture, never cached: each is shown once and replaced by the next.
  const source = useMemo(() => ({ uri: `data:image/jpeg;base64,${picture.data}` }), [picture.data]);
  return (
    <View
      style={StyleSheet.absoluteFill}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setBox((was) => (was?.width === width && was.height === height ? was : { width, height }));
      }}
    >
      <Image
        source={source}
        cachePolicy="none"
        contentFit="cover"
        contentPosition="top"
        style={[styles.picture, box ? pictureIn(box, picture) : styles.whole]}
        accessible={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  picture: { position: "absolute" },
  whole: { top: 0, left: 0, right: 0, bottom: 0 },
});
