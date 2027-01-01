import { brandLook } from "@agenteschat/client/lib/brand-look";
import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SCREEN_X, Text, useTheme } from "@/ui";
import { useBleed } from "@/ui/area";
import { CoverParallax } from "@/ui/cover";
import { SPACE } from "@/ui/rhythm";
import type { Paper } from "../shared/PaperPage";
import { BrandArt } from "./BrandArt";
import { MARK_SHADOW } from "./ConnectorIcon";

/** The brand's art, behind the bar and the mark, going into the page under it. */
export const BRAND_ART = 300;
/** The mark over it. */
export const BRAND_MARK = 100;
/** From the clock to the mark on the iPhone: its bar's buttons and some air. */
const UNDER_CLOCK = 56;

/**
 * The top of a page about one app (a service, a plugin, a connection, a server by address): its brand's art behind the
 * clear bar, moving with the page as every cover does, its mark in the middle, the page's name with what stands beside
 * it (`tag`), then what is said and done under it (`children`). The page's bar is `PaperBar` with this art as its
 * `cover`: it says the name once the one here went under it. The art runs from side to side of the window, so what
 * scrolls the page does too (`useBleed`).
 */
export function BrandHero({
  paper,
  brand,
  mark,
  lifted = true,
  title,
  tag,
  children,
}: {
  paper: Paper;
  /** Whose mark and color the art is made of. */
  brand: { iconUrl: string | null; brandColor: string | null };
  mark: ReactNode;
  /** The mark is a tile with a shadow; a logo with a shape of its own has none. */
  lifted?: boolean;
  title: string;
  tag?: ReactNode;
  children?: ReactNode;
}) {
  const { colors: c, scheme } = useTheme();
  const { top } = useSafeAreaInsets();
  const { out } = useBleed();
  const { y, bar, covers, gone } = paper;
  return (
    <View>
      <CoverParallax y={y} style={[styles.art, out]}>
        <BrandArt
          look={brandLook(brand.iconUrl, brand.brandColor)}
          template="pattern"
          surface={c.bg}
          dark={scheme === "dark"}
          words="down"
        />
      </CoverParallax>
      {/* Under the clear bar: on Android as tall as the navigator says it is (Material 3's 64 under the clock). */}
      <View style={[styles.hero, { paddingTop: Platform.OS === "android" ? bar : top + UNDER_CLOCK }]}>
        <View style={[styles.mark, lifted ? { boxShadow: MARK_SHADOW } : null]}>{mark}</View>
        <View
          style={styles.name}
          onLayout={({ nativeEvent: { layout } }) => gone.set(layout.y + layout.height - covers)}
        >
          <Text variant="display2" accessibilityRole="header" numberOfLines={2} style={styles.words}>
            {title}
          </Text>
          {tag}
        </View>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  art: { position: "absolute", top: 0, left: 0, right: 0, height: BRAND_ART },
  hero: { alignItems: "center", gap: SPACE[1], paddingHorizontal: SCREEN_X, paddingBottom: SPACE[4] },
  mark: { marginBottom: SPACE[2], borderRadius: Math.round(BRAND_MARK * 0.3) },
  // The name and what is beside it on one line, centered on it (never on its baseline); a long name gives way first.
  name: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: SPACE[2], maxWidth: "100%" },
  words: { flexShrink: 1, textAlign: "center" },
});
