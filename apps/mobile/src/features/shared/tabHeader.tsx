import { useMe } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, StyleSheet } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { PersonAvatar } from "@/ui";
import { useBarSides } from "@/ui/area";
import { BAR_PHOTO, photoRoom } from "@/ui/bar-size";
import { router } from "@/ui/navigation";
import { PAGE_X } from "@/ui/page";
import { TOUCH } from "@/ui/rhythm";
import { rippleOf } from "@/ui/ripple";
import { useColors, useDirectory, useMeId } from "./hooks";
import { usePersonPhoto } from "./photo";

const ANDROID = Platform.OS === "android";
/** Your photo at the bar's end: Material 3's bar avatar on Android (AppBarTokens.AvatarSize). */
const PHOTO = ANDROID ? 32 : BAR_PHOTO;
/** Android's ripple around it, an icon button's. */
const RIPPLE_RADIUS = 20;
/** How far in from the screen's edge Android's bar ends what it holds. */
const BAR_END = 4;

/**
 * Your name and photo as the directory has them (as Você shows them): `me` comes from the session, which the server
 * caches for minutes, so a new photo only reached the bar later. A personal workspace's mark (ADR 0159).
 */
export function useMyFace(): { name: string; photo: ReturnType<typeof usePersonPhoto> } {
  const me = useMe();
  const meId = useMeId();
  const dir = useDirectory();
  const mine = meId ? dir.memberById.get(meId) : undefined;
  const photo = usePersonPhoto(mine?.avatarUrl ?? mine?.image ?? me.data?.user.image);
  return { name: me.data?.user.name ?? "", photo };
}

/**
 * What ends a tab root's bar, past the tab's own filter or selection: you, whose photo opens Você. It ends where the bar
 * at the tabs' foot does, on every tab: changing tabs never moves it.
 */
export function You() {
  const { t } = useTranslation();
  const c = useColors();
  const face = useMyFace();
  const sides = useBarSides();
  const ends = useAnimatedStyle(() => (ANDROID ? {} : photoRoom(sides.get().end)));
  return (
    <Pressable
      onPress={() => router.push("/me")}
      accessibilityRole="button"
      accessibilityLabel={t("mobile.me.title")}
      android_ripple={rippleOf(c.ripple, { borderless: true, radius: RIPPLE_RADIUS })}
      style={({ pressed }) => [ANDROID ? styles.inBar : pressed ? styles.pressed : null]}
    >
      <Animated.View style={[styles.you, ends]}>
        <PersonAvatar name={face.name || "?"} size={PHOTO} photo={face.photo} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The system's own target around the photo, in the middle of it on Android.
  you: {
    width: TOUCH,
    height: TOUCH,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingEnd: (TOUCH - PHOTO) / 2,
  },
  // The iPhone's bar has its box there by itself.
  inBar: { marginEnd: PAGE_X - BAR_END - (TOUCH - PHOTO) / 2 },
  pressed: { opacity: 0.6 },
});
