import { type ConnectedItem, itemName } from "@agenteschat/client/lib/connected";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type HeaderAction, SCREEN_X, useTheme } from "@/ui";
import { useBleed } from "@/ui/area";
import { NavBarScrim } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { PaperBar, usePaper } from "../shared/PaperPage";
import { BRAND_ART, BRAND_MARK, BrandHero } from "./BrandHero";
import { ConnectorIcon } from "./ConnectorIcon";
import { connectionBrand, MCP_MARK } from "./logic";

/**
 * A connection's head, the same on its screen and on the screens pushed from it ("Who uses it"): its service's art
 * under a clear bar (a plug's for a server by address) with its mark, the page's title and what `head` puts under it
 * (`BrandHero`), then the page itself (`children`). The bar's own title comes in only as the page's scrolls away under
 * it, never the same words twice on screen.
 */
export function ConnectionCover({
  item,
  title,
  head,
  actions,
  children,
}: {
  /** The connection, while it loads `undefined`: its mark then waits in its place. */
  item: ConnectedItem | undefined;
  title: string;
  /** Under the title: the connection's state, its account or its name, a button. */
  head?: ReactNode;
  /** The bar's buttons (the connection's "…"). */
  actions?: HeaderAction[];
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const bleed = useBleed();
  const { paper, onScroll } = usePaper();
  const name = item ? itemName(t, item) : "";
  const brand = item ? connectionBrand(item) : null;
  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      <Animated.ScrollView
        style={bleed.out}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[bleed.in, { paddingBottom: insets.bottom + SPACE[6] }]}
      >
        <BrandHero
          paper={paper}
          brand={{ iconUrl: brand?.iconUrl ?? MCP_MARK, brandColor: brand?.brandColor ?? null }}
          mark={<ConnectorIcon def={brand} image={item?.image} label={name || "·"} size={BRAND_MARK} />}
          title={title}
        >
          {head}
        </BrandHero>
        <View style={styles.body}>{children}</View>
      </Animated.ScrollView>
      <PaperBar paper={paper} title={title} cover={BRAND_ART} actions={actions} />
      <NavBarScrim color={c.bg} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { paddingHorizontal: SCREEN_X },
});
