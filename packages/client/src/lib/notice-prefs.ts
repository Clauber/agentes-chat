import type { NoticeCategory, NoticeLevel, NoticePrefs } from "../api/types";
import { noticesAgents, noticesPeople } from "./notice-from";

/** Settings › Notifications, shared by the web and the phone (ADR 0071 §8). */

/** The levels in the order they are offered: each notifies of everything the one before it does, and more. */
export const NOTICE_LEVELS: readonly NoticeLevel[] = ["people", "agents", "all"];

export type NoticeGroup = "people" | "agents" | "work";

/** Whose notifications they are: what people say, what agents say, and what happens to the work. */
const GROUPS: Record<NoticeGroup, readonly NoticeCategory[]> = {
  people: ["mentions", "directMessages"],
  agents: ["replies", "agentMentions", "agentMessages", "routineReports", "agentCalls"],
  work: ["waiting", "waitingEmail", "threads", "tasks", "routines", "computers", "reactions"],
};

/**
 * The choices the server sent, in their groups; a group with none of them is left out, and so is the one of whoever
 * nobody was picked from: its switches would do nothing.
 */
export function noticeGroups({
  categories,
  level,
  from,
}: Pick<NoticePrefs, "categories" | "level" | "from">): { id: NoticeGroup; categories: NoticePrefs["categories"] }[] {
  const picked = level === "chosen" && from;
  return (Object.keys(GROUPS) as NoticeGroup[])
    .filter((id) => !picked || id === "work" || (id === "people" ? noticesPeople(picked) : noticesAgents(picked)))
    .map((id) => ({ id, categories: GROUPS[id].flatMap((c) => categories.filter((x) => x.id === c)) }))
    .filter((g) => g.categories.length > 0);
}

/**
 * Before the categories were split, one switch held people's mentions and DMs and another the agents', routines'
 * reports among them: a server from then sends no `directMessages`, and the apps say what its switches hold.
 */
export const noticeKey = (id: NoticeCategory, categories: NoticePrefs["categories"]) =>
  (id === "mentions" || id === "agentMentions") && !categories.some((c) => c.id === "directMessages")
    ? (`${id}Whole` as const)
    : id;
