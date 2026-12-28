import { useLinkPreview } from "@agenteschat/client";
import { previewLinks } from "@agenteschat/client/lib/preview-links";
import { siteName } from "@agenteschat/client/lib/sites";
import { Image } from "expo-image";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { serverUrl } from "@/lib/server";
import { useOrgIdMaybe } from "@/providers/org";
import { MESSAGE_CARD_X, PressScale, RADIUS, Text } from "@/ui";
import { openLink } from "../links/open-link";
import { useColors } from "../shared/hooks";
import { SiteIcon } from "../shared/SiteIcon";
import { useMessageCardFrame } from "./look";

/** As wide as a file's card at most, so a card never reads as a page of its own. */
const MAX_WIDTH = 320;
/**
 * The page's picture at the card's end: room for the shape pages draw theirs in (1200 by 630), kept from before it loads
 * so the words never move. Most carry words, which a square cut through.
 */
const THUMB_SHAPE = 1.91;
const THUMB_W = 84;
const THUMB_H = Math.round(THUMB_W / THUMB_SHAPE);

/** The host of an address (`https://www.tiktok.com/@a` → `www.tiktok.com`), or null. */
const hostOf = (href: string) => /^https:\/\/([^/?#:@]+)/i.exec(href)?.[1]?.toLowerCase() ?? null;

/**
 * The cards of the links in a message's words (`previewLinks`: its first three https addresses, never one of this
 * server), each the page's own words as the server read them (`useLinkPreview`, ADR 0278): its site with its icon, its
 * title, a line or two of what it is and its picture. A link the server can't read, or one an agent made up, shows no
 * card (its words still link it). `align`: my own message's cards stand at the end, under my bubble.
 */
export function LinkPreviews({
  body,
  messageId,
  align = "start",
}: {
  body: string;
  messageId: string;
  align?: "start" | "end";
}) {
  const links = useMemo(() => previewLinks(body, [serverUrl()]), [body]);
  if (links.length === 0) return null;
  return (
    <>
      {links.map((href) => (
        <LinkPreviewCard key={href} href={href} messageId={messageId} align={align} />
      ))}
    </>
  );
}

/** One link's card: nothing until the server has read the page, and nothing when it couldn't. */
function LinkPreviewCard({ href, messageId, align }: { href: string; messageId: string; align: "start" | "end" }) {
  const orgId = useOrgIdMaybe();
  const preview = useLinkPreview(orgId, href, messageId);
  const frame = useMessageCardFrame();
  const c = useColors();
  // Keyed by the picture it failed for: a card whose page changed its picture tries again.
  const [broken, setBroken] = useState<string | null>(null);
  const [shape, setShape] = useState(THUMB_SHAPE);
  const host = hostOf(href);
  if (!preview?.title || !host) return null;
  const site = preview.siteName || siteName(host);
  const image = preview.image && preview.image !== broken ? preview.image : null;
  return (
    <PressScale
      haptic={false}
      fill={false}
      onPress={() => openLink(href)}
      accessibilityRole="link"
      accessibilityLabel={`${preview.title}, ${site}`}
      accessibilityHint={href}
      style={[styles.wrap, align === "end" && styles.end]}
      contentStyle={[styles.card, frame.style]}
    >
      <View style={styles.words}>
        <View style={styles.site}>
          <SiteIcon host={host} />
          <Text variant="footnote" tone="muted" numberOfLines={1} style={styles.shrink}>
            {site}
          </Text>
        </View>
        <Text variant="cardTitle" numberOfLines={3}>
          {preview.title}
        </Text>
        {preview.description ? (
          <Text variant="small" tone="muted" numberOfLines={2}>
            {preview.description}
          </Text>
        ) : null}
      </View>
      {image ? (
        <View style={styles.thumbRoom}>
          <Image
            source={{ uri: image }}
            cachePolicy="memory-disk"
            contentFit="cover"
            recyclingKey={image}
            onLoad={(e) => {
              if (e.source.width > 0 && e.source.height > 0) setShape(e.source.width / e.source.height);
            }}
            onError={() => setBroken(image)}
            style={[
              styles.thumb,
              {
                // As wide as it is drawn, from a square to the whole room: a logo or a tall clip leaves no bands.
                width: THUMB_H * Math.min(Math.max(shape, 1), THUMB_SHAPE),
                backgroundColor: c.sunken,
                borderColor: c.line,
              },
            ]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </View>
      ) : null}
    </PressScale>
  );
}

const styles = StyleSheet.create({
  wrap: { alignSelf: "stretch", maxWidth: MAX_WIDTH },
  end: { alignSelf: "flex-end", width: "100%" },
  // A message card's sides, 12 above and under (the spacing scale), its picture at the end with the card's gap.
  card: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingHorizontal: MESSAGE_CARD_X,
    paddingVertical: 12,
  },
  words: { flex: 1, minWidth: 0, gap: 4 },
  // The site's icon on its line, its name beside it.
  site: { flexDirection: "row", alignItems: "center", gap: 8 },
  shrink: { flexShrink: 1 },
  thumbRoom: { width: THUMB_W, alignItems: "flex-end" },
  thumb: { height: THUMB_H, borderRadius: RADIUS.sm, borderWidth: StyleSheet.hairlineWidth },
});
