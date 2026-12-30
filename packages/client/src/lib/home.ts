import type { AppNotification, Routine, StartChoice } from "../api/types";
import { type AgentOwnerLike, ownsAgentMe } from "./agent-owner";
import { isVisible, sortWaiting } from "./notifications";
import { can } from "./permissions";

/**
 * Início (ADR 0108): what opens when the app starts, the home's parts and what each lists. Pure:
 * the web's Início and the phone's start draw them.
 */

export type StartPlace = { kind: "home" } | { kind: "channel"; channelId: string } | { kind: "last"; place: string };

/**
 * Where opening a workspace lands: the chosen channel while the person is in it, the place this device kept
 * (`last`, already checked by the app), else the home. An older server sends no choice: the home.
 */
export function startPlace(
  choice: StartChoice | undefined,
  { last, inChannel }: { last: string | null; inChannel: (channelId: string) => boolean },
): StartPlace {
  if (choice?.page === "channel" && choice.channelId && inChannel(choice.channelId))
    return { kind: "channel", channelId: choice.channelId };
  if (choice?.page === "last" && last) return { kind: "last", place: last };
  return { kind: "home" };
}

/**
 * The parts of Início, in the usual order (ADR 0135, addendum of 2026-12-30): what I had open, what waits on me, who
 * works now, the widgets, what got done since my last visit and the next routines.
 */
export const HOME_PARTS = ["recents", "waiting", "working", "widgets", "done", "routines"] as const;
export type HomePart = (typeof HOME_PARTS)[number];

/** A part as its person's home board keeps it (`Dashboard.tiles`): where it goes, and whether they put it away. */
export interface HomeTile {
  key: HomePart;
  position: number;
  hidden?: boolean;
}

export interface HomePlace {
  key: HomePart;
  hidden: boolean;
}

/**
 * Every part of Início in its person's order. One their board doesn't name goes after the one that usually comes before
 * it: all of them, for who never chose.
 */
export function homeParts(tiles: readonly HomeTile[] = []): HomePlace[] {
  const parts = [...tiles]
    .sort((a, b) => a.position - b.position)
    .filter(({ key }) => HOME_PARTS.includes(key))
    .map(({ key, hidden }): HomePlace => ({ key, hidden: hidden === true }));
  HOME_PARTS.forEach((key, i) => {
    if (parts.some((p) => p.key === key)) return;
    const before = parts.findIndex((p) => p.key === HOME_PARTS[i - 1]);
    parts.splice(before + 1, 0, { key, hidden: false });
  });
  return parts;
}

/** What is saved of them. */
export const homeTiles = (parts: readonly HomePlace[]): HomeTile[] =>
  parts.map(({ key, hidden }, position) => ({ key, position, hidden }));

/** The usual order with nothing put away: nothing to go back to. */
export const isUsualHome = (parts: readonly HomePlace[]): boolean =>
  parts.every((p, i) => p.key === HOME_PARTS[i] && !p.hidden);

export const showsPart = (parts: readonly HomePlace[], key: HomePart): boolean =>
  parts.some((p) => p.key === key && !p.hidden);

/** A part put away, or shown again where it was. */
export const withPartShown = (parts: readonly HomePlace[], key: HomePart, shown: boolean): HomePlace[] =>
  parts.map((p) => (p.key === key ? { key, hidden: !shown } : p));

/** How many rows a part of Início shows before "Ver tudo". */
export const HOME_ROWS = 3;
/** How long something an agent finished stays news on Início. */
export const DONE_MS = 7 * 86_400_000;

const DONE_KINDS: ReadonlySet<string> = new Set(["mission_finished", "routine_finished", "agent_reply"]);

const isDone = (n: AppNotification) =>
  DONE_KINDS.has(n.kind) || (n.kind === "issue_status" && n.latest.statusTo === "done");

/** "Esperando você", from the inbox: what still waits on me (not done, not snoozed), in the inbox's order. */
export const homeWaiting = (items: AppNotification[], now = Date.now()) =>
  sortWaiting(items.filter((n) => n.waiting && isVisible(n, now)));

/**
 * My widgets that stopped updating (ADR 0135): they show in "Waiting on you" with Resolve until their next good
 * update resolves them, though nothing waits on them. Newest first.
 */
export const homeWidgetFailures = (items: AppNotification[], now = Date.now()) =>
  items
    .filter((n) => n.kind === "widget_failed" && isVisible(n, now))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

/**
 * "Desde a sua última visita": what an agent finished that I haven't seen, newest first. Unread is the inbox's own
 * "not seen yet", on any device, so no visit time is kept.
 */
export const homeDone = (items: AppNotification[], now = Date.now()) =>
  items
    .filter(
      (n) => isDone(n) && n.readAt === null && isVisible(n, now) && now - new Date(n.updatedAt).getTime() <= DONE_MS,
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

/**
 * The next runs of active scheduled routines, soonest first. A widget's own routine (ADR 0135) is left out: it redoes
 * its widget in place, and one every 30 minutes would fill the list.
 */
export function upcomingRoutines<T extends Pick<Routine, "active" | "nextRunAt"> & { target?: Routine["target"] }>(
  routines: readonly T[],
  now = Date.now(),
  max = 3,
): T[] {
  const at = (r: T) => new Date(r.nextRunAt ?? "").getTime();
  return routines
    .filter((r) => r.active && r.target?.type !== "widget" && at(r) > now)
    .sort((a, b) => at(a) - at(b))
    .slice(0, max);
}

/** What this person may do of a new workspace's setup, from this membership and the agents they own. */
export const stepPermissions = (
  org: { permissions?: readonly string[] } | null | undefined,
  meId: string | null | undefined,
  agents: readonly (AgentOwnerLike & { owns?: boolean })[],
) => ({
  createAgents: can(org, "create_agents"),
  connectAi: can(org, "manage_credentials") || agents.some((a) => ownsAgentMe(a, meId)),
  talk: can(org, "talk_to_agents"),
  invite: can(org, "invite_people"),
  routines: can(org, "manage_routines"),
  pay: can(org, "manage_billing"),
});
