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
import { SiteIcon } from "../shared/SiteIcon";
import { LinkWords } from "./LinkWords";
import { useChipLine, useNamedLook } from "./look";
import { useRowEnv } from "./row-env";

const KIND_ICON: Record<NonNullable<LinkPill["kind"]>, IconName> = {
  pull: "gitPull",
  merge: "gitPull",
  issue: "issue",
};

/**
 * A bare address of a known service (the web's `LinkPill`): the service's logo and a few words, underlined; a tap opens
 * the page, as any link. The message sheet's "Copiar texto" copies the message as written, address and all.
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
  const look = useNamedLook(ink);
  return (
    <LinkWords
      accessibilityLabel={linkPillLabel(t, pill)}
      accessibilityHint={href}
      onPress={() => openLink(href)}
      style={styles.pill}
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
      {uri ? SITE_GAP : null}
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
  const look = useNamedLook(ink);
  return (
    <LinkWords
      accessibilityLabel={pill.text}
      accessibilityHint={href}
      onPress={() => openLink(href)}
      style={styles.site}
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
      {SITE_GAP}
      <RNText style={look.words}>{pill.text}</RNText>
    </LinkWords>
  );
}

/**
 * `MARK_GAP` after a site's icon: a third of the letters' size, about the web's 6. The icon fills its box, so a plain
 * space set it against the first word.
 */
const SITE_GAP = "\u2004\u2060";

const styles = StyleSheet.create({
  // Raw text in the message's paragraph, which the kit's `Text` doesn't reach: semibold on iOS, Material's medium on
  // Android.
  pill: { fontWeight: weightOn(os, weights.semibold) },
  // A site's few words are an address, not a name: the words' own weight.
  site: { fontWeight: "400" },
});
