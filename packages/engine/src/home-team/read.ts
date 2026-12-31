import type { Database } from "@agenteschat/db";
import { type LiveActivityItem, liveActivityStateOf, liveActivityStepWords, liveActivityUrl } from "../live-activity";
import { listMemberships } from "../organizations";
import type { PushLocale } from "../push-messages";
import { accountClosed } from "../standing";
import { lastDoneSeen } from "../task-manager";
import { watchTeams } from "../watch";
import type { TeamAgent, TeamNow } from "./moments";

/** Who finished last is said through the next day ("Ada finished yesterday at 8:54 PM"). */
const LAST_MS = 48 * 3600_000;

/**
 * What `userId`'s agents are at, in every workspace they read, for the widget on their phone: the requests waiting on
 * them and their own work as the Dynamic Island has them, then every agent they can talk to that is at work, each line
 * in `locale` and only as they may read it.
 */
export async function teamNow(db: Database, userId: string, locale: PushLocale, now = new Date()): Promise<TeamNow> {
  const none: TeamNow = { at: now, waiting: [], working: [], paused: [], last: null, team: [] };
  if (await accountClosed(db, userId)) return none;
  const memberships = (await listMemberships(db, userId)).filter((m) => m.permissions.has("read"));
  if (memberships.length === 0) return none;
  const since = new Date(now.getTime() - LAST_MS);
  const [{ items }, { look, teams }, done] = await Promise.all([
    liveActivityStateOf(db, userId, now),
    watchTeams(db, userId, memberships, locale, now),
    Promise.all(memberships.map((m) => lastDoneSeen(db, userId, m.orgId, since))),
  ]);
  const team = teams.flat().sort((a, b) => (b.activeAt ?? 0) - (a.activeAt ?? 0));
  const accents = new Map(memberships.map((m) => [m.orgId, m.orgAccent ?? null]));
  const agents = new Map<string, TeamAgent>(
    team.map((a) => [a.id, { id: a.id, name: a.name, look: a.look, accent: accents.get(a.orgId) ?? null }]),
  );
  const shown = (kind: (k: LiveActivityItem["kind"]) => boolean) =>
    items
      .filter((item) => kind(item.kind))
      .map((item) => ({
        // One they can't talk to may still ask them something, or work for them through another.
        agent: agents.get(item.agentId) ?? {
          id: item.agentId,
          name: item.agentName,
          look: look(item.agentId),
          accent: accents.get(item.orgId) ?? null,
        },
        line: liveActivityStepWords(locale, item),
        url: item.channelId ? liveActivityUrl(item) : null,
        until: item.resumesAt ? new Date(item.resumesAt) : null,
      }));
  const waiting = shown((kind) => kind !== "working" && kind !== "paused");
  const own = shown((kind) => kind === "working");
  const paused = shown((kind) => kind === "paused");
  const said = new Set([...waiting, ...own].map((s) => s.agent.id));
  const others = team.flatMap((a) => {
    const agent = agents.get(a.id);
    return a.working && agent && !said.has(a.id) ? [{ agent, line: a.line, url: null }] : [];
  });
  return {
    at: now,
    waiting,
    working: [...own, ...others],
    paused,
    last: done.reduce((l, d) => (d && (!l || d.at > l.at) ? d : l), null),
    team: [...agents.values()],
  };
}
