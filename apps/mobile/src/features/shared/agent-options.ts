import type { Agent } from "@agenteschat/client";
import type { PickOption } from "./PickerSheet";

/** Past this many agents the choice is a list with its search, where each one's role tells it apart. */
const ROLES_PAST = 8;

/** One of the agents, picked by its face and its name (`pickOne`). */
export const agentOptions = (agents: readonly Pick<Agent, "id" | "name" | "role">[]): PickOption[] =>
  agents.map(({ id, name, role }) => ({
    key: id,
    label: name,
    ...(agents.length > ROLES_PAST && role.trim() ? { sub: role.trim() } : {}),
    leading: { kind: "agent", agentId: id },
  }));
