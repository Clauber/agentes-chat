/**
 * What an agent's page shows to one person: the one list the page (web and phone) asks before it draws a part that can
 * hide, and `product_help` asks before it gives that part's path. `scripts/settings-map.ts` reads from the page's
 * source which parts each row stands behind, and its test fails when a row hides itself behind anything else.
 */
export interface AgentPageFacts {
  /** The team's right hand (ADR 0137), whose page has tabs of its own. */
  rightHand: boolean;
  /** This person sees how the agent works. */
  details: boolean;
  /** They change everything of it (`canManage`). */
  manages: boolean;
  /** They own it or change everything of it. */
  decides: boolean;
  /** They change its instructions, role and skills at least (`canEdit`). */
  edits: boolean;
  /** They answer for it themselves, not through a role. */
  mine: boolean;
  /** Alone in a personal workspace. */
  solo: boolean;
  /** Who talks to it, and who edits it, is a list of people. */
  audiencePicked: boolean;
  editorsPicked: boolean;
  /** Their workspace permissions. */
  managesAgents: boolean;
  configures: boolean;
  administers: boolean;
  addsApps: boolean;
  /** They connected a mailbox it doesn't use yet, theirs alone to give. */
  givesMailbox: boolean;
  /** It has an email address, on or off. */
  email: boolean;
  /** An AI answers for it. */
  ai: boolean;
  /** The workspace is on hold until its bill is settled. */
  held: boolean;
  /** People pick the computers agents work on here: a server of one's own. */
  picksComputers: boolean;
  /** They may watch its computer, and it has one. */
  watches: boolean;
  computer: boolean;
  /** The MCP servers of the computer it works on: none to offer, one by one, or only all of them (an older program). */
  toolServers: "none" | "each" | "all";
  /** This person's own right hand has tool servers where it thinks for them (`rightHandToolServers`). */
  rightHandServers: boolean;
  /** The workspace has calls, and its agents may call people. */
  calls: boolean;
  callsPeople: boolean;
  /** The workspace has departments. */
  departments: boolean;
  /** Some agent thinks, or was paid for this month, through an API key. */
  usesApi: boolean;
}

/** `needs` ends "It shows only …": said to an agent, so it names what is missing without saying what this agent has. */
const part = <K extends keyof AgentPageFacts>(needs: string, shows: (f: Pick<AgentPageFacts, K>) => boolean) => ({
  needs,
  shows,
});

export const AGENT_PAGE = {
  details: part<"details">("to whoever the agent answers or who edits it", (f) => f.details),
  manages: part<"manages">("to who may edit any agent (manage_agents)", (f) => f.manages),
  decides: part<"decides">("to the agent's owner and who may edit any agent (manage_agents)", (f) => f.decides),
  edits: part<"edits">("to who edits the agent", (f) => f.edits),
  managesAgents: part<"managesAgents">("to who may edit any agent (manage_agents)", (f) => f.managesAgents),
  configures: part<"configures">("to who configures the workspace (configure)", (f) => f.configures),
  administers: part<"administers">("to administrators of the workspace", (f) => f.administers),
  addsApps: part<"addsApps">("to who may connect apps (manage_connectors)", (f) => f.addsApps),
  asksForApps: part<"addsApps">("to who may not connect apps themselves", (f) => !f.addsApps),
  givesApps: part<"manages" | "givesMailbox">(
    "to who may edit any agent (manage_agents), or who has a mailbox of their own to give it",
    (f) => f.manages || f.givesMailbox,
  ),
  /** The tabs the right hand has none of: it keeps its settings, instructions, apps, skills, memory and email. */
  ownTabs: part<"rightHand">("on other agents' pages, never the right hand's", (f) => !f.rightHand),
  rightHand: part<"rightHand">("on the right hand's page", (f) => f.rightHand),
  emailTab: part<"email" | "edits">(
    "for an agent with an email address, to who edits the agent",
    (f) => f.email && f.edits,
  ),
  email: part<"email">("for an agent with an email address", (f) => f.email),
  owner: part<"solo" | "mine">("where more than one person could own it", (f) => !(f.solo && f.mine)),
  audience: part<"solo" | "audiencePicked">("where someone else could talk to it", (f) => !f.solo || f.audiencePicked),
  editors: part<"rightHand" | "solo" | "editorsPicked">(
    "where someone else could edit it, never on the right hand's page",
    (f) => !f.rightHand && (!f.solo || f.editorsPicked),
  ),
  others: part<"solo">("in a workspace with other people", (f) => !f.solo),
  ai: part<"ai">("once the agent has an AI", (f) => f.ai),
  thinks: part<"ai" | "held">("while the workspace isn't on hold", (f) => f.ai || !f.held),
  picksComputer: part<"picksComputers" | "decides">(
    "on a self-hosted server, to the agent's owner and who may edit any agent",
    (f) => f.picksComputers && f.decides,
  ),
  /** The right hand's own row: about another agent these facts say nothing of it. */
  rightHandComputer: part<"rightHand" | "watches">(
    "to who may watch the right hand's computer",
    (f) => !f.rightHand || f.watches,
  ),
  watchesComputer: part<"watches" | "computer" | "decides">(
    "for an agent with a computer, to who may watch it",
    (f) => f.watches && (f.computer || !f.decides),
  ),
  toolServers: part<"toolServers">("for an agent on a computer a person connected", (f) => f.toolServers !== "none"),
  eachToolServer: part<"toolServers">(
    "while the program on the agent's computer lists its servers one by one",
    (f) => f.toolServers === "each",
  ),
  everyToolServer: part<"toolServers">(
    "while the program on the agent's computer is too old to list its servers one by one",
    (f) => f.toolServers === "all",
  ),
  /** The right hand's own row, each person's: on other agents' pages it is `toolServers`. */
  rightHandServers: part<"rightHandServers">(
    "where the right hand thinks for this person on a computer with tool servers of theirs or of agents that answer them",
    (f) => f.rightHandServers,
  ),
  calls: part<"calls">("in a workspace with calls", (f) => f.calls),
  callsPeople: part<"callsPeople">("in a workspace whose agents may call people", (f) => f.callsPeople),
  departments: part<"departments" | "manages">(
    "once the workspace has departments, to who may edit any agent",
    (f) => f.departments && f.manages,
  ),
  usesApi: part<"usesApi">("while the workspace pays for AI through an API key", (f) => f.usesApi),
} as const;

export type AgentPagePart = keyof typeof AGENT_PAGE;

/** `AgentPageFacts.toolServers`, from the agent's computer as its owner reads it (`GET …/agents/{id}/computer`). */
export const toolServersOn = (
  pc: { target: { kind: string }; ownMcp?: { servers?: unknown } | null | undefined } | null | undefined,
): AgentPageFacts["toolServers"] =>
  !pc?.ownMcp || pc.target.kind !== "machine" ? "none" : pc.ownMcp.servers ? "each" : "all";

/** The part a tab, or a section of its Settings, stands behind; one that isn't here always shows. */
const TAB_PARTS: Partial<Record<string, AgentPagePart>> = {
  overview: "ownTabs",
  activity: "ownTabs",
  files: "ownTabs",
  usage: "ownTabs",
  settings: "ownTabs",
  email: "emailTab",
};
export const SECTION_PARTS = { danger: "manages", calls: "calls" } as const satisfies Record<string, AgentPagePart>;

interface Place {
  screen: string;
  when?: readonly (readonly AgentPagePart[])[];
}

/** The parts a place of the settings map stands behind, its tab's first: one list for each way to it, none when it always shows. */
export function waysTo({ screen, when = [[]] }: Place): AgentPagePart[][] {
  const tab = TAB_PARTS[screen.replace(/^agent:/, "")];
  const ways = when.map((parts) => [...(tab && screen.startsWith("agent:") ? [tab] : []), ...parts]);
  return ways.some((parts) => parts.length === 0) ? [] : ways;
}

/**
 * The part that keeps a place of the settings map off this agent's page for this person; null when it is there. Of
 * several, one of `first` when it is among them.
 */
export function missingPart(
  place: Place,
  facts: AgentPageFacts,
  first: readonly AgentPagePart[] = [],
): AgentPagePart | null {
  if (place.screen.startsWith("agent:") && !AGENT_PAGE.details.shows(facts)) return "details";
  const missing = waysTo(place).map((parts) => parts.filter((p) => !AGENT_PAGE[p].shows(facts)));
  if (missing.some((parts) => parts.length === 0)) return null;
  return missing.flat().find((p) => first.includes(p)) ?? missing[0]?.[0] ?? null;
}
