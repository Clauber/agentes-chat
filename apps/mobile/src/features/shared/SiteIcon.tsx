import { siteDomain, siteIconPath } from "@agenteschat/adapters/site-domain";
import { useSiteIconRetry } from "@agenteschat/client/lib/site-icons";
import { siteName } from "@agenteschat/client/lib/sites";
import { isDarkSurface } from "@agenteschat/ui/sky/workspace";
import { Image as SiteImage } from "expo-image";
import type { ReactNode } from "react";
import { Text as RNText, StyleSheet, View } from "react-native";
import { serverUrl } from "@/lib/server";
import { useTheme } from "@/ui/theme";

/** A site's paper and letter, the same in both themes (the web's `--site-paper`, `--site-ink`). */
export const SITE_PAPER = "#ffffff";
const SITE_INK = "#111111";

/**
 * A site's icon, as the server keeps it (ADR 0278 §9; the web's `SiteIcon`): asked by its registrable domain, never from
 * the site. While it loads, the empty tile; with none, the site's first letter, or `fallback` (a globe where one stood),
 * asking again a little later in case the server was still fetching it. One `size`-point box whatever it shows, so the
 * line never shifts: the picture alone, with no paper or ring (a white plate under a favicon read as a box), the letter
 * on the site's paper. `tile`: it leads a list row among other rows' tiles, on a tile of the theme (as the web's vault
 * sets it). The server turns a mark that would vanish on what is under it: the theme's surfaces, or a solid one whose
 * words are `ink` (a bubble of mine, the browser's frame). Decorative: the words beside name it.
 */
export function SiteIcon({
  host,
  size = 18,
  fallback,
  tile = false,
  ink,
}: {
  host: string;
  size?: number;
  fallback?: ReactNode;
  tile?: boolean;
  ink?: string | undefined;
}) {
  const { colors: c, scheme } = useTheme();
  const domain = siteDomain(host.replace(/:\d+$/, ""));
  const { waiting, missed } = useSiteIconRetry(domain);
  if (fallback && (!domain || waiting)) return fallback;
  const on = ink ? (isDarkSurface(ink) ? "light" : "dark") : scheme;
  const uri = domain && !waiting ? `${serverUrl()}${siteIconPath(domain, on)}` : null;
  const framed = tile || !uri;
  const inner = Math.round(size * (framed ? 0.78 : 0.9));
  return (
    <View
      style={[
        styles.siteIcon,
        { width: size, height: size },
        framed
          ? [
              styles.tile,
              {
                borderRadius: Math.round(size * 0.28),
                borderColor: c.line2,
                backgroundColor: uri ? c.sunken : SITE_PAPER,
              },
            ]
          : null,
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {uri ? (
        <SiteImage
          source={{ uri }}
          cachePolicy="memory-disk"
          style={{ width: inner, height: inner, borderRadius: framed ? 0 : 2 }}
          contentFit="contain"
          onError={missed}
        />
      ) : (
        <RNText style={[styles.siteLetter, { fontSize: Math.round(size * 0.55) }]} allowFontScaling={false}>
          {siteName(host).charAt(0)}
        </RNText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  siteIcon: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  tile: { borderWidth: StyleSheet.hairlineWidth },
  siteLetter: { color: SITE_INK, fontWeight: "700", textTransform: "uppercase" },
});
