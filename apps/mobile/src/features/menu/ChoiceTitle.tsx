import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { CHROME_MAX_SCALE, Icon, Pressable, TakesOver, Text, useTheme } from "@/ui";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { useFontScale } from "@/ui/text-scale";
import { widthOf } from "@/ui/word-width";
import { BAR_NAME, barTitle, GLYPH, useBarRoom } from "./BarTitle";
import { titleScale } from "./logic";

const ANDROID = Platform.OS === "android";
/** What ends the bar beside its word ("Change"): the button around that, and the air before it. */
const BUTTON = ANDROID ? 16 : 54;
/** How large that word is written, and the most it grows with the text size: in an iPhone's own button, never. */
const WORD = ANDROID ? 14 : 17;
const GROWS = ANDROID ? CHROME_MAX_SCALE : 1;
/** What the glyph lacks of a finger's room, on each side of it. */
const AROUND = (TOUCH - GLYPH) / 2;

/**
 * A place's bar while its rows are being picked, in the place of its name: how many are, and the way out where the
 * menu's glyph stood. It folds as the name does, so a choice begun down the list keeps the bar it had. `action` is what
 * the bar's end says can be done with them.
 */
export function ChoiceTitle({
  y,
  title,
  action,
  onClose,
}: {
  y: SharedValue<number>;
  title: string;
  action: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const word = WORD * Math.min(GROWS, Math.max(1, useFontScale())) * widthOf(action);
  const room = useBarRoom(BUTTON + word);
  const folds = useAnimatedStyle(() => ({ transform: [{ scale: titleScale(y.get()) }] }));
  return (
    <TakesOver>
      <View style={[barTitle.press, barTitle.row, room]}>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t("mobile.common.cancel")}
          hitSlop={{ top: AROUND, bottom: AROUND, left: AROUND, right: SPACE[2] }}
          style={({ pressed }) => [barTitle.glyph, pressed && PRESSED]}
        >
          <Icon name="x" size={GLYPH} color={colors.ink} />
        </Pressable>
        <Animated.View style={[barTitle.place, WORDS, folds]}>
          <Text
            variant="display2"
            numberOfLines={1}
            // Beside a long word it gets a little smaller before it is cut.
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            accessibilityRole="header"
            style={[BAR_NAME, COUNT]}
          >
            {title}
          </Text>
        </Animated.View>
      </View>
    </TakesOver>
  );
}

/** Nothing stands past them, as the dot past a name's arrow does. */
const WORDS = { paddingRight: 0 };
/** As tall as its letters: in a line of a fixed height, an iPhone sets what it makes smaller under the middle. */
const COUNT = { flexShrink: 1, lineHeight: undefined };
const PRESSED = { opacity: 0.5 };
