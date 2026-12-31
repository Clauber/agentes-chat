import type { TFunction } from "i18next";
import type { ConnectionAudience, OrgRole, Person } from "../api/types";
import { namesText } from "./format";

/** A person or a role a team app can be opened to. */
export interface AudienceSubject {
  kind: "person" | "role";
  id: string;
}

const listOf = (kind: AudienceSubject["kind"]) => (kind === "person" ? "userIds" : "roleIds");

/** Whether a person or a role is named on an app's list. */
export const inAudience = (a: ConnectionAudience, s: AudienceSubject) => a[listOf(s.kind)].includes(s.id);

/** The app opened to a person or a role by name, or closed to them. */
export function withInAudience(a: ConnectionAudience, s: AudienceSubject, on: boolean): ConnectionAudience {
  const key = listOf(s.kind);
  const rest = a[key].filter((id) => id !== s.id);
  return { ...a, [key]: on ? [...rest, s.id] : rest };
}

/**
 * The app opened to everyone, or only to its list. A list with nobody on it starts with who closes the app: off it, they
 * couldn't give the app to an agent any more. Opened again, a list of them alone is forgotten.
 */
export function withEveryone(a: ConnectionAudience, everyone: boolean, actorId: string | null): ConnectionAudience {
  const names = a.roleIds.length + a.userIds.length;
  if (!everyone && names === 0 && actorId) return { ...a, everyone, userIds: [actorId] };
  return { ...a, everyone, userIds: everyone && names === 1 ? a.userIds.filter((id) => id !== actorId) : a.userIds };
}

/** The same people and roles, in whatever order they were added. A list nobody reads (everyone uses it) counts too. */
export function sameAudience(a: ConnectionAudience, b: ConnectionAudience) {
  const same = (x: string[], y: string[]) => x.length === y.length && x.every((id) => y.includes(id));
  return a.everyone === b.everyone && same(a.roleIds, b.roleIds) && same(a.userIds, b.userIds);
}

/** Who is on a closed app's list, by name: the roles first. A role deleted or a person gone since isn't. */
const listedNames = (a: ConnectionAudience, roles: OrgRole[], people: Person[]) => [
  ...roles.filter((r) => a.roleIds.includes(r.id)).map((r) => r.name),
  ...people.filter((p) => a.userIds.includes(p.userId)).map((p) => p.name),
];

/** Who may use an app, for a row that already says what it is about: "Todos", "Suporte e Ana", "Ninguém". */
export function audienceText(t: TFunction, a: ConnectionAudience, roles: OrgRole[], people: Person[]) {
  if (a.everyone) return t("connectors.audience.all");
  const names = listedNames(a, roles, people);
  return names.length === 0 ? t("connectors.audience.nobody") : namesText(t, names, 3);
}

/** Beside an app's other facts in a list, where only a closed one says so: who is on its list is one click away. */
export function closedAudienceText(t: TFunction, a: ConnectionAudience, roles: OrgRole[], people: Person[]) {
  if (a.everyone) return null;
  return t(listedNames(a, roles, people).length === 0 ? "connectors.audience.none" : "connectors.audience.some");
}
