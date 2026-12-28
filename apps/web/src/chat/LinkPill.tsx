import {
  linkPillLabel,
  linkPillText,
  type LinkPill as Pill,
  type SitePill as SitePillOf,
} from "@agenteschat/client/lib/link-pills";
import { DarkSurface, Icon, type IconName, SolidBubble, useDarkTheme } from "@agenteschat/ui";
import { useContext } from "react";
import { useTranslation } from "react-i18next";
import { SiteIcon } from "@/components/browser/SiteIcon";
import { markStyle } from "@/components/ConnectorIcon";

const KIND_ICON: Record<NonNullable<Pill["kind"]>, IconName> = {
  pull: "gitPull",
  merge: "gitPull",
  issue: "issue",
};

/**
 * A bare address of a known service (`linkPill`), as a pill like a #channel's: the service's logo and a few words. It
 * stays an ordinary link: the same new tab, the full address on hover, in its context menu and when copied
 * (`copyPillAddresses`).
 */
export function LinkPill({ href, pill }: { href: string; pill: Pill }) {
  const { t } = useTranslation();
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="channel-ref link-pill"
      title={href}
      aria-label={linkPillLabel(t, pill)}
    >
      <span className="link-pill__mark ac-pillmark" style={markStyle(pill.iconUrl, pill.brandColor)} />
      {pill.kind ? (
        <>
          {pill.name}{" "}
          <span className="link-pill__ref">
            <Icon name={KIND_ICON[pill.kind]} size={14} inline />
            {pill.ref}
          </span>
        </>
      ) : (
        linkPillText(t, pill)
      )}
    </a>
  );
}

/**
 * A bare address of any other site (`sitePill`), drawn as a known service's pill: the site's icon as this server keeps
 * it (a globe when it has none) and a few words ("tiktok.com/@trips/…"). It stays an ordinary link: the same new tab,
 * the full address on hover, in its context menu and when copied.
 */
export function SitePill({ href, pill }: { href: string; pill: SitePillOf }) {
  const bubble = useContext(SolidBubble);
  const dark = useDarkTheme();
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="channel-ref link-pill link-pill--site"
      title={href}
    >
      <span className="link-pill__globe ac-pillmark" aria-hidden="true">
        <DarkSurface.Provider value={bubble === "strong" || (bubble === "ink" ? !dark : dark)}>
          <SiteIcon host={new URL(href).hostname} fallback={<Icon name="globe" size={14} />} />
        </DarkSurface.Provider>
      </span>
      {pill.text}
    </a>
  );
}
