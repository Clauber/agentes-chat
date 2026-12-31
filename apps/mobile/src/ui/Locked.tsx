import { type ReactNode, useEffect } from "react";
import { Keyboard, type StyleProp, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { motion } from "./theme";

/** What a lock's controls fade to, and how long it lasts before they do: a quick answer never shows as a blink. */
const DIM = 0.6;
const UNSEEN_MS = 200;
const FADE = { duration: motion.fast, easing: motion.easeOut };

/**
 * `<Locked when={sending}>` turns off every control inside while its action runs, or once its result is final: no touch
 * reaches them, the keyboard closes on the field in use, the words stay. It is a real box, so it takes the children's
 * place in the layout: `style` gives it what the parent gave them (a `gap`). A `loading` Button and a Cancel that really
 * cancels stay outside: this dims what it holds, once it has lasted (`UNSEEN_MS`). Inside a ScrollView, never around
 * it: the page must still scroll.
 * `keepKeyboard`: the keyboard stays up. The screens before the app ask one thing after another on the same keyboard;
 * closing it while a step's request ran and reopening it on the next field made the whole screen jump twice.
 * `readable`: a lock that lasts (a workspace being deleted), so screen readers still read what it holds.
 *
 * It stays a view of its own, on and off (`collapsable`): React Native drops a box that only lays out, so a lock that
 * opened took everything it holds out of the screen and put it in again. A screen that saves and then closes did that
 * as it left, and Android crashed on it ("The specified child already has a parent"); on the iPhone the fields lost the
 * keyboard, `keepKeyboard` or not.
 */
export function Locked({
  when,
  style,
  keepKeyboard = false,
  readable = false,
  children,
}: {
  when: boolean;
  style?: StyleProp<ViewStyle>;
  keepKeyboard?: boolean;
  readable?: boolean;
  children: ReactNode;
}) {
  useEffect(() => {
    if (when && !keepKeyboard) Keyboard.dismiss();
  }, [when, keepKeyboard]);
  const seen = useSharedValue(when ? DIM : 1);
  useEffect(() => {
    seen.set(when ? withDelay(UNSEEN_MS, withTiming(DIM, FADE)) : withTiming(1, FADE));
  }, [seen, when]);
  const dimmed = useAnimatedStyle(() => ({ opacity: seen.get() }));
  return (
    <Animated.View
      collapsable={false}
      pointerEvents={when ? "none" : "auto"}
      aria-hidden={when && !readable}
      style={[style, dimmed]}
    >
      {children}
    </Animated.View>
  );
}
