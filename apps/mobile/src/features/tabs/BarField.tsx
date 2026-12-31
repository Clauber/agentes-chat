import { memo, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { findNodeHandle, Platform, StyleSheet, TextInput, type TextInputInstance, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { focusField, Icon, motion as MOTION, PressScale, useTheme } from "@/ui";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { fieldText } from "@/ui/Text";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { AlongFace } from "../work-along/WorkAlong";
import { BAR, endMark } from "./bar";
import { type BarControl, useBarState } from "./control";
import { type BarMotion, NO_FIELD } from "./use-bar-motion";

const ANDROID = Platform.OS === "android";
/** The "+", as far from the field's end as from its top. */
const PLUS = 36;
const PLUS_ROOM = (BAR.field - PLUS) / 2;
const MAGNIFIER = 20;
/** From the field's start to its magnifier, and past it to the words. */
const MARK_X = SPACE[4];
const WORDS_X = MARK_X + MAGNIFIER + SPACE[2];

/**
 * The search's field at the tabs' foot, always there, over whatever place is in front: a tap opens the search where the
 * thumb already is. It stands on the bar's glass (`BarGlass`) and never moves on it: what "New" opens grows behind it,
 * and only what is written there takes its place (`away`). At its end, who is at work, then "+": the root's own (an
 * agent in Agents) or what there is to start. While either is open the "+" is a × (`endMark`).
 */
export const BarField = memo(function BarField({
  control,
  motion,
  foot,
  away,
}: {
  control: BarControl;
  motion: BarMotion;
  /** How far over the screen's bottom edge it stands. */
  foot: number;
  away: boolean;
}) {
  const { t } = useTranslation();
  const { colors, scheme, reducedMotion } = useTheme();
  const searching = useBarState(control, (s) => s.searching);
  const words = useBarState(control, (s) => s.words);
  // Under the app's own things to start are the people and agents to talk to: it finds the others.
  const finds = useBarState(control, (s) => s.make === "all" && s.create === null);
  const input = useRef<TextInputInstance>(null);
  const { rides, fieldTag } = motion;
  useEffect(() => {
    fieldTag.set(findNodeHandle(input.current) ?? NO_FIELD);
    return control.field.hand({
      focus: () => focusField(input.current),
      blur: () => input.current?.blur(),
      focused: () => input.current?.isFocused() ?? false,
    });
  }, [control, fieldTag]);
  const hint = t(finds ? "mobile.new.search" : "mobile.tabs.search");
  return (
    <Animated.View
      collapsable={false}
      pointerEvents={away ? "none" : "auto"}
      accessibilityElementsHidden={away}
      importantForAccessibility={away ? "no-hide-descendants" : "auto"}
      style={[styles.field, { bottom: foot, opacity: away ? 0 : 1 }, reducedMotion ? null : away ? GOES : COMES]}
    >
      <TextInput
        ref={input}
        value={words}
        onChangeText={control.type}
        onFocus={() => {
          rides.set(true);
          control.open();
        }}
        onSubmitEditing={control.submit}
        accessibilityLabel={hint}
        placeholder={hint}
        placeholderTextColor={colors.muted}
        keyboardAppearance={scheme}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        maxFontSizeMultiplier={CHROME_MAX_SCALE}
        style={[styles.words, { color: colors.ink }]}
      />
      <View style={styles.magnifier}>
        <Icon name="search" size={MAGNIFIER} color={colors.ink} weight="medium" />
      </View>
      {searching ? null : <AlongFace />}
      <Plus control={control} motion={motion} searching={searching} words={words} />
    </Animated.View>
  );
});

/** Out of the way of what is written in its place, and back once that is nearly gone. */
const GOES = { transitionProperty: "opacity" as const, transitionDuration: MOTION.fast };
const COMES = { transitionProperty: "opacity" as const, transitionDuration: MOTION.base, transitionDelay: 60 };

/**
 * "New", in the ink: one mark that turns into the way out of what it opened, still in the ink, and in the search into a
 * quiet × (`endMark`).
 */
function Plus({
  control,
  motion,
  searching,
  words,
}: {
  control: BarControl;
  motion: BarMotion;
  searching: boolean;
  words: string;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const own = useBarState(control, (s) => s.create);
  const making = useBarState(control, (s) => s.make !== null);
  const typing = useKeyboardState((s) => s.isVisible);
  const does = making ? "leave" : endMark(searching, typing, words);
  const off = does === "new" && own?.disabled === true;
  const press = () => {
    if (does === "new") control.plus();
    else if (does === "leave") control.leave();
    else if (does === "close") control.close();
    else {
      control.type("");
      control.field.get()?.focus();
    }
  };
  const label =
    does === "new"
      ? (own?.label ?? t("mobile.new.title"))
      : t(does === "clear" ? "mobile.a11y.clearSearch" : "mobile.common.close");
  const { search, made } = motion;
  const turn = useAnimatedStyle(() => ({
    transform: [{ rotate: `${Math.max(45 * search.get(), 135 * made.get())}deg` }],
  }));
  const strong = useAnimatedStyle(() => ({ opacity: 1 - search.get() }));
  const quiet = useAnimatedStyle(() => ({ opacity: search.get() }));
  return (
    <PressScale
      to={0.92}
      disabled={off}
      onPress={press}
      hitSlop={PLUS_REACH}
      accessibilityRole="button"
      accessibilityState={{ disabled: off }}
      accessibilityLabel={label}
      ripple={{ borderless: true, radius: TOUCH / 2 }}
      style={[styles.plus, off ? styles.off : null]}
    >
      <Animated.View style={[styles.mark, { backgroundColor: colors.ink }, strong]} />
      <Animated.View style={[styles.mark, { backgroundColor: colors.tonal }, quiet]} />
      <Animated.View style={[styles.mark, turn]}>
        <Animated.View style={[styles.mark, strong]}>
          <Icon name="plus" size={22} color={colors.bg} weight="semibold" />
        </Animated.View>
        <Animated.View style={[styles.mark, quiet]}>
          <Icon name="plus" size={22} color={colors.ink} weight="semibold" />
        </Animated.View>
      </Animated.View>
    </PressScale>
  );
}

/** Past the "+" to the field's edges and a little over them: a finger's whole target. */
const PLUS_REACH = { top: PLUS_ROOM, bottom: PLUS_ROOM, left: SPACE[1], right: PLUS_ROOM };

const styles = StyleSheet.create({
  field: {
    position: "absolute",
    left: BAR.side,
    right: BAR.side,
    height: BAR.field,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[2],
    paddingEnd: PLUS_ROOM,
  },
  // The words' own box is the whole field from its start, so a tap on the magnifier puts the cursor in it too.
  words: {
    ...fieldText("body"),
    flex: 1,
    height: BAR.field,
    paddingStart: WORDS_X,
    paddingVertical: 0,
    ...(ANDROID ? { textAlignVertical: "center" as const, includeFontPadding: false } : null),
  },
  magnifier: { position: "absolute", left: MARK_X, top: (BAR.field - MAGNIFIER) / 2, pointerEvents: "none" },
  plus: { width: PLUS, height: PLUS, borderRadius: PLUS / 2 },
  off: { opacity: 0.4 },
  mark: { ...StyleSheet.absoluteFill, borderRadius: PLUS / 2, alignItems: "center", justifyContent: "center" },
});
