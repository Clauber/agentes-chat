import type { ApiClient } from "../api/client";
import { ApiError } from "../api/http";
import type { AgentAccess, ConnectionLevelSaved } from "../api/types";
import { type Level, saveLevels } from "./access-levels";

/** One agent's new level on a connection. */
export interface ConnectionLevelChange {
  id: string;
  to: Level;
}

/** The most agents the server takes in one save. */
const AT_ONCE = 500;
/** How many agents are saved side by side on a server from before the one save. */
const SIDE_BY_SIDE = 4;

/**
 * One connection's level on many agents, in one request however many they are: what each has now, and the first refusal
 * when some were refused. A server from before it (the phone app may be newer than the server) saves them one by one.
 */
export async function saveConnectionLevels(
  api: Pick<ApiClient, "access" | "scopes">,
  orgId: string,
  connectionId: string,
  changes: readonly ConnectionLevelChange[],
): Promise<{ saved: ConnectionLevelSaved[]; error?: unknown }> {
  const saved: ConnectionLevelSaved[] = [];
  let error: unknown;
  for (let i = 0; i < changes.length; i += AT_ONCE) {
    const some = changes.slice(i, i + AT_ONCE);
    try {
      const out = await api.access.setConnection(
        orgId,
        connectionId,
        some.map(({ id, to }) => ({ agentId: id, level: to })),
      );
      saved.push(...out.agents);
      const [refused] = out.failed;
      if (refused) error ??= new ApiError(403, refused.code, refused.message);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        const each = await oneByOne(api, orgId, connectionId, some);
        saved.push(...each.saved);
        error ??= each.error;
      } else error ??= e;
    }
  }
  return error === undefined ? { saved } : { saved, error };
}

async function oneByOne(
  api: Pick<ApiClient, "access" | "scopes">,
  orgId: string,
  connectionId: string,
  changes: readonly ConnectionLevelChange[],
) {
  const saved: ConnectionLevelSaved[] = [];
  const left = [...changes];
  let error: unknown;
  const next = async () => {
    for (let c = left.shift(); c; c = left.shift()) {
      try {
        const tree = await saveLevels(api, orgId, c.id, { [`connector:${connectionId}`]: c.to });
        const connection = tree.connectors.find((x) => x.connectionId === connectionId) ?? null;
        saved.push({ agentId: c.id, all: tree.all, connection });
      } catch (e) {
        error ??= e;
      }
    }
  };
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, next));
  return { saved, error };
}

/** An agent's access with one connection as a save left it, every other part as it was read. */
export function withConnection(
  tree: AgentAccess,
  connectionId: string,
  { all, connection }: ConnectionLevelSaved,
): AgentAccess {
  if (!connection) return { ...tree, all, connectors: tree.connectors.filter((c) => c.connectionId !== connectionId) };
  const listed = tree.connectors.some((c) => c.connectionId === connectionId);
  return {
    ...tree,
    all,
    connectors: listed
      ? tree.connectors.map((c) => (c.connectionId === connectionId ? connection : c))
      : [...tree.connectors, connection],
  };
}
