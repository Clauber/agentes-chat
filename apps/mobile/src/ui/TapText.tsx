import type { ComponentProps } from "react";
import { Text as RNText } from "react-native";
import { useTap } from "./tap";

/**
 * React Native's own `Text` that is pressed, taking only a tap where something scrolls (`useTap`), as the kit's
 * `Pressable` does. A piece of its own, so only words that are pressed pay for it.
 */
export function TapText({ onPress, onLongPress, ...rest }: ComponentProps<typeof RNText>) {
  const tap = useTap();
  return (
    <RNText
      {...rest}
      {...(onPress || onLongPress ? { onResponderGrant: tap.landed } : {})}
      {...(onPress ? { onPress: tap.only(onPress, onLongPress) } : {})}
      {...(onLongPress ? { onLongPress: tap.holds(onLongPress) } : {})}
    />
  );
}
