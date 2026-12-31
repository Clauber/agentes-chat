import { matchesWords } from "@agenteschat/ui/search";
import type { TFunction } from "i18next";
import type { NoticeFrom } from "../api/types";
import { namesText } from "./format";

/** Settings › Notifications › Selected: whose notifications I want, picked by name on the web and the phone alike. */

/** Everyone, every agent, or a role, a person or an agent by its id. */
export type NoticeFromKey = "people" | "agents" | `r:${string}` | `u:${string}` | `a:${string}`;

export const NOTICE_FROM_NOBODY: NoticeFrom = {
  allPeople: false,
  allAgents: false,
  roleIds: [],
  userIds: [],
  agentIds: [],
};

const LISTS = { r: "roleIds", u: "userIds", a: "agentIds" } as const;
const listOf = (key: NoticeFromKey) => LISTS[key.charAt(0) as keyof typeof LISTS];

/** Whether they are on the list by name. */
export function inNoticeFrom(from: NoticeFrom, key: NoticeFromKey): boolean {
  if (key === "people") return from.allPeople;
  if (key === "agents") return from.allAgents;
  return from[listOf(key)].includes(key.slice(2));
}

/** Already heard with everyone, or with every agent: there is nothing to add by name. */
export const coveredByAll = (from: NoticeFrom, key: NoticeFromKey): boolean =>
  key !== "people" && key !== "agents" && (key.startsWith("a:") ? from.allAgents : from.allPeople);

/** Put on the list or taken out of it. Everyone takes the place of the people and roles there, as all agents do. */
export function withNoticeFrom(from: NoticeFrom, key: NoticeFromKey, on: boolean): NoticeFrom {
  if (key === "people") return { ...from, allPeople: on, ...(on ? { roleIds: [], userIds: [] } : {}) };
  if (key === "agents") return { ...from, allAgents: on, ...(on ? { agentIds: [] } : {}) };
  const list = listOf(key);
  const rest = from[list].filter((id) => id !== key.slice(2));
  return { ...from, [list]: on ? [...rest, key.slice(2)] : rest };
}

export const noticesPeople = (from: NoticeFrom) => from.allPeople || from.roleIds.length + from.userIds.length > 0;
export const noticesAgents = (from: NoticeFrom) => from.allAgents || from.agentIds.length > 0;
export const noticesNobody = (from: NoticeFrom) => !noticesPeople(from) && !noticesAgents(from);

/** Who is still here among those picked: a role deleted, a person or an agent gone since has no name to show. */
export function presentFrom(from: NoticeFrom, here: ReadonlySet<NoticeFromKey>): NoticeFrom {
  const kept = (kind: keyof typeof LISTS) => from[LISTS[kind]].filter((id) => here.has(`${kind}:${id}`));
  return { ...from, roleIds: kept("r"), userIds: kept("u"), agentIds: kept("a") };
}

/** What the list is split by: people, roles, and agents. */
export type NoticeFromKind = "people" | "roles" | "agents";
export const NOTICE_FROM_KINDS: readonly NoticeFromKind[] = ["people", "roles", "agents"];

const kindOf = (key: NoticeFromKey): NoticeFromKind =>
  key === "agents" || key.startsWith("a:") ? "agents" : key.startsWith("r:") ? "roles" : "people";

/** How many of a kind are picked by name. Everyone and every agent aren't a number. */
export const noticesPicked = (from: NoticeFrom, kind: NoticeFromKind): number =>
  from[({ people: "userIds", roles: "roleIds", agents: "agentIds" } as const)[kind]].length;

/** Someone on the list, as both apps show and find them. */
export interface NoticeFromRow {
  key: NoticeFromKey;
  name: string;
  /** What tells them apart beside the name (an agent's role, how many hold a role). */
  detail?: string;
  /** What else finds them (a person's email). */
  words?: string;
}

/**
 * The whole list, by kind: everyone (or every agent) first, then the ones picked as it opened (`was`), which hold
 * their place while others are picked, then the rest. `kind` keeps one, `typed` who it finds; a kind with nobody goes.
 */
export function noticeFromGroups<T extends NoticeFromRow>(
  rows: readonly T[],
  { was, kind, typed = "" }: { was: NoticeFrom; kind?: NoticeFromKind | undefined; typed?: string },
): { kind: NoticeFromKind; rows: T[] }[] {
  const place = ({ key }: T) => (key.includes(":") ? (inNoticeFrom(was, key) ? 1 : 2) : 0);
  return NOTICE_FROM_KINDS.filter((k) => !kind || k === kind)
    .map((k) => ({
      kind: k,
      rows: rows
        .filter((r) => kindOf(r.key) === k)
        .filter((r) => matchesWords(`${r.name} ${r.detail ?? ""} ${r.words ?? ""}`, typed))
        .sort((a, b) => place(a) - place(b)),
    }))
    .filter((g) => g.rows.length > 0);
}

/** People by their names, and by their email too where two of them share one. */
export function noticeFromPeople<P extends { userId: string; name: string; email: string }>(people: readonly P[]) {
  const said = (p: P) => p.name.trim().toLowerCase();
  const names = people.map(said);
  const shared = new Set(names.filter((name, i) => names.indexOf(name) !== i));
  return people.map((person) => ({
    person,
    key: `u:${person.userId}` as const,
    name: person.name,
    words: person.email,
    ...(shared.has(said(person)) ? { detail: person.email } : {}),
  }));
}

/** The same ones, in whatever order they were picked. */
export function sameNoticeFrom(a: NoticeFrom, b: NoticeFrom): boolean {
  const same = (x: string[], y: string[]) => x.length === y.length && x.every((id) => y.includes(id));
  return (
    a.allPeople === b.allPeople &&
    a.allAgents === b.allAgents &&
    same(a.roleIds, b.roleIds) &&
    same(a.userIds, b.userIds) &&
    same(a.agentIds, b.agentIds)
  );
}

/** Who they are, by name, in the order of `named`: "Suporte, Ana e Nina", or "Ninguém" once all are gone. */
export function noticeFromText(t: TFunction, from: NoticeFrom, named: { key: NoticeFromKey; name: string }[]): string {
  const names = named.filter(({ key }) => inNoticeFrom(from, key)).map(({ name }) => name);
  return names.length === 0 ? t("noticePrefs.from.nobody") : namesText(t, names, 3);
}

/** How many are picked, beside Save. With everyone or every agent among them no number says it: their names do. */
export function noticeFromCount(t: TFunction, from: NoticeFrom, named: { key: NoticeFromKey; name: string }[]): string {
  const count = NOTICE_FROM_KINDS.reduce((sum, kind) => sum + noticesPicked(from, kind), 0);
  return from.allPeople || from.allAgents || count === 0
    ? noticeFromText(t, from, named)
    : t("newChannel.selected", { count });
}
