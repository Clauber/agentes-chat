import type { ConnectorDef } from "@agenteschat/client";
import { markTones } from "@agenteschat/client/lib/brand-look";
import { Image } from "expo-image";
import { useMemo, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { appHeaders, lastCookie } from "@/lib/auth";
import { serverUrl } from "@/lib/server";
import { Icon, type IconName, ROW_ICON } from "@/ui";
import { useTheme } from "@/ui/theme";
import { useColors } from "../shared/hooks";
import { iconUri, ownMarkUri, serverIconUri } from "./logic";

const ANDROID = Platform.OS === "android";
/** How much of a row's box a logo fills: it has no air of its own, where a line icon's drawing leaves some. */
const ROW_MARK = 20;
/** The corners of an icon a server gave, in a row: a whole square picture, where a logo has its own shape. */
const ROW_CORNER = 5;

/** The mark lifted off its art: a hairline and a soft shadow under it. */
export const MARK_SHADOW = "0 0 0 0.5px rgba(0,0,0,0.08), 0 8px 22px -10px rgba(0,0,0,0.4)";

/**
 * A service's mark on a tile, as the web draws it: a one-color brand icon tinted in the brand's color (the ink for
 * near-black brands), else a mark in its own colors (the web's `/brands/` files, or the icon a server connected by
 * address gave as `image`, loaded with the session), else a plug on a neutral tile, never initials (two letters read as a
 * word beside the name). `check`: a small check on the corner once it
 * is connected (no tags). On Android the tile's edge is 1 dp in the separator's tone, an outlined card's: a white tile
 * on the light page showed no edge in a hairline of the faintest line.
 */
export function ConnectorIcon({
  def,
  size: asked = 44,
  check = false,
  image,
  bare = false,
}: {
  def: Pick<ConnectorDef, "iconUrl" | "brandColor"> | null;
  /** The service's name, said beside the mark by the caller (the tile itself is hidden from screen readers). */
  label: string;
  /** `row`: leading a list row (`GroupedRow`'s `logo`), the mark alone at the line icons' size. */
  size?: number | "row";
  check?: boolean;
  image?: string | null;
  /** The mark alone, no tile around it (a request card's name line), the plug too. */
  bare?: boolean;
}) {
  const row = asked === "row";
  const size = row ? ROW_ICON : asked;
  const { colors: c, scheme } = useTheme();
  const uri = def ? iconUri(serverUrl(), def.iconUrl) : null;
  const mark = def ? ownMarkUri(serverUrl(), def.iconUrl) : null;
  // Stable per URL, so the image isn't fetched again on every render. The web's own files are public: no session.
  const own = useMemo(() => {
    if (mark) return { uri: mark };
    const at = uri ? null : serverIconUri(serverUrl(), image, scheme);
    return at ? { uri: at, headers: appHeaders(lastCookie()) } : null;
  }, [uri, mark, image, scheme]);
  // A saved call keeps the icon its server had then, and a newer icon deletes that file: the plug instead.
  const [failed, setFailed] = useState<string | null>(null);
  const tint = markTones(def?.brandColor)?.[scheme] ?? c.ink;
  const radius = Math.round(size * 0.3);
  // No logo: our plug on the sunken tile, as `IconTile` draws a built-in tool.
  const plain = !uri && !(own && own.uri !== failed);
  const tile = plain ? c.sunken : c.raised;
  const loose = bare || row;
  // Bare, the logo fills its box (no tile's margin around it).
  const drawn = (share: number) => (row ? ROW_MARK : Math.round(size * (loose ? 1 : share)));
  const box = (share: number) => ({ width: drawn(share), height: drawn(share) });
  return (
    <View
      style={[
        styles.tile,
        { width: size, height: size },
        loose
          ? styles.bare
          : { borderRadius: radius, backgroundColor: tile, borderColor: ANDROID ? c.separator : c.line },
      ]}
      accessible={false}
    >
      {uri ? (
        <Image source={{ uri }} cachePolicy="memory-disk" tintColor={tint} contentFit="contain" style={box(0.5)} />
      ) : own && own.uri !== failed ? (
        <Image
          source={own}
          cachePolicy="memory-disk"
          onError={() => setFailed(own.uri)}
          contentFit="contain"
          style={[box(0.58), row && !mark ? styles.given : null]}
        />
      ) : (
        <Icon
          name="plug"
          size={row ? ROW_ICON : Math.round(size * (loose ? 0.85 : 0.58))}
          color={row ? c.ink2 : c.muted}
        />
      )}
      {check ? (
        <View style={[styles.check, { backgroundColor: c.ok, borderColor: c.bg }]}>
          {/* The ring's color for the mark too: white on dark's light green was hard to read. */}
          <Icon name="check" size={12} color={c.bg} />
        </View>
      ) : null}
    </View>
  );
}

/** One of our own icons on the same tile (a built-in tool, a mailbox), where a service would show its mark. */
export function IconTile({ name, size = 20, bare = false }: { name: IconName; size?: number; bare?: boolean }) {
  const c = useColors();
  // Bare: the icon alone, as a request card's name line draws a mark (no tile inside a card).
  if (bare)
    return (
      <View style={[styles.tile, styles.bare, { width: size, height: size }]} accessible={false}>
        <Icon name={name} size={Math.round(size * 0.85)} color={c.muted} />
      </View>
    );
  return (
    <View
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.3),
          backgroundColor: c.sunken,
          borderColor: c.line,
        },
      ]}
      accessible={false}
    >
      <Icon name={name} size={Math.round(size * 0.62)} color={c.muted} />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: "center", justifyContent: "center", borderWidth: ANDROID ? 1 : StyleSheet.hairlineWidth },
  bare: { borderWidth: 0 },
  given: { borderRadius: ROW_CORNER },
  check: {
    position: "absolute",
    right: -4,
    bottom: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
