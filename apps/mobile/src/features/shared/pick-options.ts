import type { Actor, Agent } from "@agenteschat/client";
import type { PickOption } from "./PickerSheet";

/** Past this many agents the choice is a list with its search, where each one's role tells it apart. */
const ROLES_PAST = 8;

/**
 * The agents to pick from, each by its face and its name (`pickOne`, `pickSeveral`). `roles`: with what each does under
 * the name, as a sheet has the room for. One alone is picked by the name while they are few, in a menu at the finger.
 */
export const agentOptions = (
  agents: readonly Pick<Agent, "id" | "name" | "role">[],
  { roles = agents.length > ROLES_PAST }: { roles?: boolean } = {},
): PickOption[] =>
  agents.map(({ id, name, role }) => ({
    key: id,
    label: name,
    ...(roles && role.trim() ? { sub: role.trim() } : {}),
    leading: { kind: "agent", agentId: id },
  }));

/** The people to pick from, each by their photo and name, over what tells two of a name apart (their @, their email). */
export const personOptions = <P extends { userId: string; name: string }>(
  people: readonly P[],
  sub?: (person: P) => string | null | undefined,
): PickOption[] =>
  people.map((p) => ({
    key: p.userId,
    label: p.name,
    ...(sub?.(p) ? { sub: sub(p) ?? undefined } : {}),
    leading: { kind: "person", userId: p.userId },
  }));

/** A person or an agent as an option's key, where one picks from both: an id alone doesn't say which it is. */
export const actorKey = ({ type, id }: Actor) => `${type}:${id}`;
export const actorOf = (key: string): Actor =>
  key.startsWith("agent:") ? { type: "agent", id: key.slice(6) } : { type: "person", id: key.slice(7) };

/** Someone of a list of both, by their face and name, over a person's @ or an agent's role. */
export const actorOption = (who: Actor, name: string, sub?: string | null): PickOption => ({
  key: actorKey(who),
  label: name,
  ...(sub?.trim() ? { sub: sub.trim() } : {}),
  leading: who.type === "agent" ? { kind: "agent", agentId: who.id } : { kind: "person", userId: who.id },
});

/** Options as a group of their own in a list, under its name ("" for none). */
export const inGroup = (name: string, options: readonly PickOption[]): PickOption[] =>
  options.map((o, i) => (i === 0 ? { ...o, section: name } : o));

/** The same person or agent. */
export const sameActor = (a: Actor, b: Actor) => a.type === b.type && a.id === b.id;

/** Nobody, as a choice: the key it answers with, and the row that leads the others. */
export const NOBODY = "nobody";
export const nobodyOption = (label: string): PickOption => ({
  key: NOBODY,
  label,
  leading: { kind: "icon", name: "x" },
});
