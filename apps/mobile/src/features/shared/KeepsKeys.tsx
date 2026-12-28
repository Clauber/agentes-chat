import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useTranslation } from "react-i18next";
import { AppState, Keyboard, StyleSheet, TextInput, type TextInputInstance, View } from "react-native";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { focusField } from "@/ui";
import { os } from "@/ui/Text";

/** What a page's fields tell it of its keyboard: one came for it, or the one that has it is going away. */
interface Keys {
  /** Whether it is held for the one that came. */
  comes: () => boolean;
  goes: (field: TextInputInstance | null) => void;
}
const KeysOfPage = createContext<Keys | null>(null);

/** By then no other field came: writing is over, and the keyboard goes. */
const NOBODY_MS = 120;

/**
 * The iPhone says where the keyboard goes as it starts to, and what rides it (`Dock`) is moved there and then, inside the
 * keyboard's own animation. While a change of React's is still on its way to the screen Reanimated moves nothing,
 * though, and the glass gets to its place afterwards, in one jump: up there ahead of the keyboard, or down behind it.
 * So nothing changes around the moment a field takes the keyboard or lets go of it: this is once what was on its way is
 * on the screen. What a field that comes asks for the keyboard with, and what a page changes with as one lets go of it
 * (`onBlur`). Android's glass follows the keyboard frame by frame: at once there.
 */
export function onceDrawn(then: () => void) {
  if (os !== "ios") return then();
  scheduleOnUI(() => {
    "worklet";
    globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(() => scheduleOnRN(then)));
  });
}

/**
 * A button that ends the writing: the keyboard is let go of first, and `ends` comes by the field's own `onBlur`. At once
 * where no field holds one. What React Native commits may get to Android's screen ahead of what was asked of a field in
 * the same press, and one that goes away with the keyboard leaves it to the next there is: there it stayed up, on the
 * page's unseen one.
 */
export function letKeysGo(input: RefObject<TextInputInstance | null>, ends: () => void) {
  if (input.current?.isFocused()) return input.current.blur();
  ends();
  Keyboard.dismiss();
}

/**
 * A page where one field gives way to another keeps the keyboard up in between (ADR 0339). React Native lets go of it as
 * the field that has it goes away, before the next one is there: at every Return in a document the iPhone's went down
 * and came back, and Android's stayed down. An unseen field of the page holds it for that moment. Place it around the
 * page, whose fields say so with `HandsKeysOn`.
 */
export function KeepsKeys({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const between = useRef<TextInputInstance>(null);
  const nobody = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keys = useMemo<Keys>(
    () => ({
      comes: () => {
        clearTimeout(nobody.current);
        return between.current?.isFocused() ?? false;
      },
      goes: (field) => {
        // Android says who has it a moment after it moved: until then the last one heard of is the unseen field.
        if (!field?.isFocused() && !between.current?.isFocused()) return;
        between.current?.focus();
        clearTimeout(nobody.current);
        nobody.current = setTimeout(() => onceDrawn(() => between.current?.blur()), NOBODY_MS);
      },
    }),
    [],
  );
  return (
    <KeysOfPage value={keys}>
      {children}
      {/* After the page, whose first part is the one that scrolls under the bar. */}
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {/* The kind of field the page's are, so the keyboard doesn't change on its way from one to the next. */}
        <TextInput
          ref={between}
          multiline
          value=""
          caretHidden
          importantForAutofill="no"
          accessibilityLabel={t("mobile.live.text.placeholder")}
          style={styles.between}
        />
      </View>
    </KeysOfPage>
  );
}

/**
 * What a field inside `HandsKeysOn` gives as its `autoFocus`. Android's takes the keyboard by itself as it comes into the
 * window, and what is asked of it in the same commit may get there first: a field that has it before it is in sight
 * never tells, and the page that follows the keyboard's field goes on following the last. The iPhone's is asked to.
 */
export const TAKES_KEYS = os === "android";

/**
 * Around a field that takes the keyboard as it comes (`TAKES_KEYS`): from the one before it, and as it goes away for the
 * next.
 */
export function HandsKeysOn({ input, children }: { input: RefObject<TextInputInstance | null>; children: ReactNode }) {
  const keys = useContext(KeysOfPage);
  useLayoutEffect(() => {
    const held = keys?.comes();
    if (os === "ios") {
      // Held by the page it is up already: nothing rides anywhere, and the next letter may be on its way.
      if (held) input.current?.focus();
      else onceDrawn(() => input.current?.focus());
    }
    // A part's effects are cleared before those of what stands in it, so this comes before React Native lets go.
    return () => keys?.goes(input.current);
  }, [keys, input]);
  useEffect(() => {
    if (os !== "android") return;
    // Android's menus are windows of their own, and no keyboard comes up for a field under one: opened by what was
    // picked there, it asks again once the menu is gone.
    const back = AppState.addEventListener("focus", () => {
      if (input.current?.isFocused() && !Keyboard.isVisible()) focusField(input.current);
    });
    return () => back.remove();
  }, [input]);
  return children;
}

const styles = StyleSheet.create({
  // Android gives the keyboard to nothing that has no size.
  between: { position: "absolute", left: 0, bottom: 0, width: 1, height: 1, padding: 0, opacity: 0 },
});
