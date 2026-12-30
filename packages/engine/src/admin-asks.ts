import { and, eq, isNull, like, schema, sql } from "@agenteschat/db";
import { agentAnsweredSince } from "./agent-answered";
import { getAgent } from "./agents";
import { agentManagerIds, agentOwnerIds } from "./audience";
import { recordAudit } from "./audit";
import { CONNECTOR_CATALOG } from "./connectors/catalog";
import { serverKey } from "./connectors/oauth-mcp";
import { mcpPreset, serverUrlShown } from "./connectors/presets";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { adminsOf, cardAskGroup } from "./notification-producers";
import { type NotificationDeps, notify, resolveNotifications } from "./notifications";
import { can, type Membership, requirePermission } from "./organizations";
import type { RolePermission } from "./permissions";
import { speechOwnerIn } from "./speech-settings";
import { hostOf } from "./vault/views";

/**
 * "Pedir a um admin": what a person can't do here themselves, sent to who can as an inbox row (`admin_ask`) that does
 * it, or opens where it's done, in one click.
 * `channel_agent`: add an agent to a channel (after "@" picked one that isn't there); done once it is added.
 * `create_agents`: let the asker create agents (Members, where roles are given).
 * `webhook`: set up a service's webhook for routines (`provider`: github, sentry).
 * `voice`: choose what turns voice into text on this server (Settings › Voice): only its owner can, so only they hear it.
 * `connector`: connect the service an agent's Connect card names (`messageId`, `offer_connect_app`), or the one the
 * asker was refused at (`connector`: its id in the connectors catalog, or a server's address); connecting it
 * anywhere answers the ask, settles the card and wakes that agent (`settleConnectCards`).
 * `agent_ai`: get an agent an AI that answers (its plan at the limit, its sign-in ended, its key refused, none at all):
 * its owner hears, else who manages it; done once the agent has answered with an AI (`settleAgentAiAsks`).
 */
export type AdminAsk =
  | { what: "channel_agent"; channelId: string; agentId: string }
  | { what: "create_agents" }
  | { what: "webhook"; provider: string }
  | { what: "voice" }
  | { what: "connector"; messageId: string }
  | { what: "connector"; connector: string }
  | { what: "agent_ai"; agentId: string };

/** Who answers each ask, by the permission it needs; `voice` by who owns the server, `agent_ai` by who has the agent. */
const DECIDES: Record<Exclude<AdminAsk["what"], "voice" | "agent_ai">, RolePermission> = {
  channel_agent: "manage_channels",
  create_agents: "manage_roles",
  webhook: "manage_connectors",
  connector: "manage_connectors",
};

const SERVICE_NAMES: Record<string, string> = { github: "GitHub", sentry: "Sentry" };

const AGENT_AI_ASK = "admin-ask:agent_ai:";

export const adminAskKey = (orgId: string, ask: AdminAsk, askerId: string) =>
  ask.what === "channel_agent"
    ? `admin-ask:channel_agent:${ask.channelId}:${ask.agentId}`
    : ask.what === "webhook"
      ? `admin-ask:webhook:${orgId}:${ask.provider}`
      : ask.what === "voice"
        ? `admin-ask:voice:${orgId}`
        : ask.what === "connector"
          ? `admin-ask:connector:${"messageId" in ask ? ask.messageId : `${orgId}:${serverKey(ask.connector)}`}`
          : ask.what === "agent_ai"
            ? `${AGENT_AI_ASK}${ask.agentId}`
            : `admin-ask:create_agents:${askerId}`;

/**
 * Sends the ask to everyone who may do it. Refused to someone who may do it themselves (`admin_ask.self`). Asked again
 * while its row (one per channel and agent, per service, per asker) is unread, that row gains who asked; once it was
 * read or done, a new row comes.
 */
export async function askAdmins(deps: NotificationDeps, actorId: string, orgId: string, ask: AdminAsk) {
  const membership = await requirePermission(deps.db, actorId, orgId, "read");
  const { to, mine, label } = await decidersOf(deps, actorId, orgId, ask, membership);
  if (mine) throw new ConflictError("You can do this yourself", "admin_ask.self");
  const source: { channelId?: string; agentId?: string; connector?: string; label?: string } = {};
  if (ask.what === "channel_agent") {
    const [channel] = await deps.db
      .select({ name: schema.channels.name })
      .from(schema.channels)
      .where(
        and(
          eq(schema.channels.id, ask.channelId),
          eq(schema.channels.orgId, orgId),
          isNull(schema.channels.archivedAt),
        ),
      );
    const [agent] = await deps.db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.id, ask.agentId), eq(schema.agents.orgId, orgId)));
    if (!channel || !agent) throw new NotFoundError("Channel or agent not found");
    Object.assign(source, { channelId: ask.channelId, agentId: ask.agentId, label: channel.name });
  }
  if (ask.what === "agent_ai") Object.assign(source, { agentId: ask.agentId, label });
  if (ask.what === "connector" && "connector" in ask) Object.assign(source, serviceSource(ask.connector));
  if (ask.what === "connector" && "messageId" in ask) {
    Object.assign(source, await connectCardSource(deps, orgId, ask.messageId));
    // Sent on, it no longer waits on who sent it. It still waits on whoever it did among those who get the ask.
    await resolveNotifications(deps, orgId, { groupKey: cardAskGroup(ask.messageId), userIds: [actorId] });
  }
  const sent = await notify(deps, {
    orgId,
    userIds: to,
    kind: "admin_ask",
    groupKey: adminAskKey(orgId, ask, actorId),
    waiting: ask.what === "channel_agent",
    actor: { type: "user", id: actorId },
    source,
    latest: {
      reason: ask.what,
      ...(ask.what === "webhook" ? { title: SERVICE_NAMES[ask.provider] ?? ask.provider } : {}),
      ...(ask.what === "connector" ? { title: source.label } : {}),
    },
  });
  await recordAudit(deps.db, {
    orgId,
    actor: { type: "person", id: actorId },
    action: "admin.ask",
    target: { type: "organization", id: orgId },
    // The admin's row has the address whole, to connect it. The log has it as it shows any other.
    details: "connector" in ask ? { ...ask, connector: serverUrlShown(ask.connector) } : { ...ask },
  });
  return { sent: sent.length };
}

/** Whom the ask goes to, and whether the asker is one of them. */
async function decidersOf(
  deps: NotificationDeps,
  actorId: string,
  orgId: string,
  ask: AdminAsk,
  membership: Membership,
): Promise<{ to: string[]; mine: boolean; label?: string }> {
  if (ask.what === "voice") {
    const owner = await speechOwnerIn(deps.db, orgId);
    return { to: owner ? [owner.userId] : [], mine: owner?.userId === actorId };
  }
  if (ask.what === "agent_ai") {
    const agent = await getAgent(deps.db, orgId, ask.agentId);
    if (!agent || agent.archivedAt) throw new NotFoundError("Agent not found");
    const [owners, managers] = await Promise.all([
      agentOwnerIds(deps.db, orgId, agent),
      agentManagerIds(deps.db, orgId, agent.id),
    ]);
    return {
      to: owners.length > 0 ? owners : managers,
      mine: owners.includes(actorId) || managers.includes(actorId),
      label: agent.name,
    };
  }
  const key = DECIDES[ask.what];
  return { to: await adminsOf(deps, orgId, key), mine: can(membership, key) };
}

/** The service an ask names itself: a catalog entry, else a server by its address, called by its host. */
function serviceSource(connector: string) {
  const label = CONNECTOR_CATALOG[connector]?.label ?? mcpPreset(connector)?.label;
  if (label) return { connector, label };
  const url = connector.length <= 1000 && URL.canParse(connector) ? new URL(connector) : null;
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw new ValidationError("Name a connector of the catalog, or a server's address");
  }
  return { connector: url.toString(), label: url.hostname };
}

/** The service a Connect card names (the catalog's name, else its server's host), read from the card itself. */
async function connectCardSource(deps: NotificationDeps, orgId: string, messageId: string) {
  const [row] = await deps.db
    .select({ meta: schema.messages.meta, channelId: schema.messages.channelId })
    .from(schema.messages)
    .where(and(eq(schema.messages.orgId, orgId), eq(schema.messages.id, messageId)));
  const card = row?.meta.actionCard as { kind?: unknown; params?: { connector?: unknown; url?: unknown } } | undefined;
  if (!row || card?.kind !== "connect_app") throw new NotFoundError("Connect card not found");
  const connector = typeof card.params?.connector === "string" ? card.params.connector : null;
  const url = typeof card.params?.url === "string" ? card.params.url : null;
  const label =
    (connector && (CONNECTOR_CATALOG[connector]?.label ?? mcpPreset(connector)?.label)) || (url && hostOf(url));
  return { label: label || "MCP" };
}

/** An agent joined a channel: whoever was asked to add it there is answered. */
export const resolveChannelAgentAsks = (deps: NotificationDeps, orgId: string, channelId: string, agentId: string) =>
  resolveNotifications(deps, orgId, {
    groupKey: adminAskKey(orgId, { what: "channel_agent", channelId, agentId }, ""),
    kind: "admin_ask",
  }).catch(() => 0);

/** Closes the open asks for an agent's AI whose agent answered with one since (a sweep, every workspace's). */
export async function settleAgentAiAsks(deps: NotificationDeps): Promise<number> {
  const { notifications: n } = schema;
  const over = await deps.db
    .select({ id: n.id, orgId: n.orgId })
    .from(n)
    .where(
      and(
        isNull(n.doneAt),
        eq(n.kind, "admin_ask"),
        like(n.groupKey, `${AGENT_AI_ASK}%`),
        agentAnsweredSince(sql`${n.orgId}`, sql`(${n.source}->>'agentId')::uuid`, sql`${n.updatedAt}`),
      ),
    );
  for (const orgId of new Set(over.map((r) => r.orgId)))
    await resolveNotifications(deps, orgId, { ids: over.filter((r) => r.orgId === orgId).map((r) => r.id) });
  return over.length;
}
