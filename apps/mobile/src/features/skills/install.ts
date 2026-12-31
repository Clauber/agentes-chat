import { type CardInstall, cardInstallAgent } from "@agenteschat/client/lib/action-cards";
import { githubSkillLink, type skillPickOf } from "@agenteschat/client/lib/skills";

/** What a link or a .zip holds: the skills to pick from, and the ones that can't be installed. */
export type SkillOffer = NonNullable<ReturnType<typeof skillPickOf>>;

/** A .zip picked on this phone. */
export interface PhoneZip {
  uri: string;
  name: string;
  size?: number;
}

/** A .zip of this phone on its way in, with what the server already said of it. */
interface PhoneInstall {
  zip: PhoneZip;
  /** It holds several, to pick from. */
  offer?: SkillOffer;
  /** Only for the person, as it was asked. */
  personal?: boolean;
}

/** Where the skills to install come from. */
export type SkillSource =
  | { from: "link"; url: string }
  /** A .zip an agent sent in a conversation, which the server reads from Drive. */
  | { from: "file"; id: string; name: string }
  | ({ from: "zip" } & PhoneInstall);

const PAGE = "/settings/skills/new";

/** The .zips picked on this phone, by the number their page's address names them with. */
const picked = new Map<string, PhoneInstall>();

/** The page that installs from a link, or from a .zip of this phone. */
export const installHref = {
  link: (url: string) => `${PAGE}?url=${encodeURIComponent(url)}`,
  /** The file stays in memory: an address that named it could come from outside the app and name any other. */
  zip(install: PhoneInstall) {
    const id = String(picked.size + 1);
    picked.set(id, install);
    return `${PAGE}?zip=${id}`;
  },
};

/** What the install page's address says to install from, or null when it says nothing this phone knows. */
export function skillSource(at: {
  url?: string | undefined;
  file?: string | undefined;
  name?: string | undefined;
  zip?: string | undefined;
}): SkillSource | null {
  if (at.file) return { from: "file", id: at.file, name: at.name ?? "" };
  if (at.zip) {
    const install = picked.get(at.zip);
    return install ? { from: "zip", ...install } : null;
  }
  const url = githubSkillLink(at.url ?? "");
  return url ? { from: "link", url } : null;
}

/**
 * The install an agent's card on this phone opened last, in memory only: a link from outside the app to the install
 * page that names an agent turns nothing on for it.
 */
let opened: CardInstall | null = null;

/** Said by an agent's install card right before it opens the install page. */
export function openedFromCard(install: CardInstall) {
  opened = install;
}

/** The agent the install page's address (`url`, `agent`) may turn what installs on for: only the card's own. */
export const routeAgent = (url?: string, agent?: string) => cardInstallAgent(opened, url, agent);
