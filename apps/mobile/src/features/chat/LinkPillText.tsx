import { markTones } from "@agenteschat/client/lib/brand-look";
import { type LinkPill, linkPillLabel, linkPillText, type SitePill } from "@agenteschat/client/lib/link-pills";
import { Image } from "expo-image";
import { Text as RNText, StyleSheet } from "react-native";
import { serverUrl } from "@/lib/server";
import { type ChipLine, Icon, type IconName, InlineMark, type TextVariant } from "@/ui";
import { os } from "@/ui/Text";
import { useTheme } from "@/ui/theme";
import { weightOn, weights } from "@/ui/type-scale";
import { iconUri } from "../connectors/logic";
import { openLink } from "../links/open-link";
import { useColors } from "../shared/hooks";
import { SiteIcon } from "../shared/SiteIcon";
import { LinkWords } from "./LinkWords";
import { pillLook } from "./logic";
import { useChipLine, useRowLook } from "./look";
import { useRowEnv } from "./row-env";

/** A pill's plate and words where it stands (`pillLook`): this conversation's look, and the bubble's ink under it. */
function usePillLook(ink: string | undefined) {
  return pillLook(useRowLook().style === "bubbles", useColors(), ink);
}

const KIND_ICON: Record<NonNullable<LinkPill["kind"]>, IconName> = {
  pull: "gitPull",
  merge: "gitPull",
  issue: "issue",
};

/**
 * A bare address of a known service (the web's `LinkPill`): the service's logo and a few words on a #channel's plate;
 * a tap opens the page, as any link. The message sheet's "Copiar texto" copies the message as written, address and all.
 * `ink`: over a solid bubble of mine, the bubble's words' color, which its words and logo take.
 */
export function LinkPillText({
  href,
  pill,
  line,
  ink,
}: {
  href: string;
  pill: LinkPill;
  line: ChipLine | TextVariant;
  ink?: string | undefined;
}) {
  const at = useChipLine(line);
  const { t } = useRowEnv();
  const { colors: c, scheme } = useTheme();
  const kind = pill.kind ? KIND_ICON[pill.kind] : null;
  const uri = iconUri(serverUrl(), pill.iconUrl);
  const look = usePillLook(ink);
  return (
    <LinkWords
      accessibilityLabel={linkPillLabel(t, pill)}
      accessibilityHint={href}
      onPress={() => openLink(href)}
      style={[styles.pill, look.pill]}
    >
      {uri ? (
        <InlineMark line={at}>
          {(size) => (
            <Image
              source={{ uri }}
              cachePolicy="memory-disk"
              tintColor={ink ?? markTones(pill.brandColor)?.[scheme] ?? c.ink}
              contentFit="contain"
              style={{ width: size, height: size }}
            />
          )}
        </InlineMark>
      ) : null}
      {uri ? MARK_GAP : " "}
      {kind ? (
        <>
          <RNText style={look.words}>{pill.name}</RNText>{" "}
          <InlineMark line={at}>{(size) => <Icon name={kind} size={size} color={look.icon} />}</InlineMark>
          <RNText style={look.words}>{pill.ref}</RNText>
        </>
      ) : (
        <RNText style={look.words}>{linkPillText(t, pill)}</RNText>
      )}
    </LinkWords>
  );
}

/**
 * A bare address of any other site (`sitePill`), drawn as a known service's pill: the site's icon as the server keeps it
 * (a globe without one) and a few words ("tiktok.com/@trips/…"); a tap opens the page in the in-app browser's sheet. The
 * full address is its hint and stays in "Copiar texto". `ink`: as a known service's.
 */
export function SitePillText({
  href,
  pill,
  line,
  ink,
}: {
  href: string;
  pill: SitePill;
  line: ChipLine | TextVariant;
  ink?: string | undefined;
}) {
  const at = useChipLine(line);
  const look = usePillLook(ink);
  return (
    <LinkWords
      accessibilityLabel={pill.text}
      accessibilityHint={href}
      onPress={() => openLink(href)}
      style={[styles.pill, styles.site, look.pill]}
    >
      <InlineMark line={at}>
        {(size) => (
          <SiteIcon
            host={new URL(href).hostname}
            size={size}
            ink={ink}
            fallback={<Icon name="globe" size={size} color={look.icon} />}
          />
        )}
      </InlineMark>
      {MARK_GAP}
      <RNText style={look.words}>{pill.text}</RNText>
    </LinkWords>
  );
}

/** Between a pill's mark and its words, about the web's 6: a plain space set the mark against the first word. */
const MARK_GAP = "\u2002";

const styles = StyleSheet.create({
  // Raw text in the message's paragraph, which the kit's `Text` doesn't reach: semibold on iOS, Material's medium on
  // Android.
  pill: { fontWeight: weightOn(os, weights.semibold), borderRadius: 4 },
  // A site's few words are an address, not a name: the words' own weight.
  site: { fontWeight: "400" },
});
