import type { PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, gte, inArray, isNull, rowsOf, schema, sql } from "@agenteschat/db";
import { adminAskKey } from "../admin-asks";
import { publishDelivery } from "../delivery";
import { publishMessageCreated } from "../events";
import { messageView } from "../messages";
import type { Notice } from "../notices";
import { CARD_WAITS_MS, cardAskGroup } from "../notification-producers";
import { resolveNotifications } from "../notifications";
import { deliverNoticeToRun } from "../run-resume";
import { activeConnections } from "./connections";
import { isCustom } from "./custom";
import { serverKey } from "./oauth-mcp";
import { isOwnGitAccount } from "./own-github";
import { presetOf } from "./presets";

const { agentRuns, agentScopes, channels, customTools, messages, users } = schema;

/**
 * A connection's tools are usable now, however it was made (the card's own dialog, Settings, after an admin was
 * asked): every Connect card (`offer_connect_app`) still open for it turns connected, and the agent that posted each
 * hears it as a notice in that conversation, which wakes it to go on with what the person asked. A server's tools come
 * in working (ADR 0016 addendum of 2026-12-09); one with a tool stored with no level, from before that, settles nothing
 * until its next listing or save gives it one. A personal connection settles only its
 * person's cards: other people's agents don't get it. A person's own git account has no tools and settles none. An
 * agent the connection isn't on hears that, to say who gives it. Never throws: connecting already succeeded.
 */
export async function settleConnectCards(
  deps: { db: Database; pubsub?: PubSub },
  connection: {
    id: string;
    orgId: string;
    connector: string;
    serverUrl: string;
    label: string;
    ownerUserId: string | null;
    createdByUserId: string | null;
  },
): Promise<number> {
  try {
    if (isOwnGitAccount(connection)) return 0;
    const custom = isCustom(connection);
    if (custom) {
      const [pending] = await deps.db
        .select({ id: customTools.id })
        .from(customTools)
        .where(
          and(eq(customTools.connectionId, connection.id), isNull(customTools.access), isNull(customTools.removedAt)),
        )
        .limit(1);
      if (pending) return 0;
    }
    const key = serverKey(connection.serverUrl);
    // A one-click server's card names its preset, not its address.
    const ids = custom ? [presetOf(connection)?.id].filter((x): x is string => !!x) : [connection.connector];
    // The team's connection answers whoever asked an admin for it by its name or its address.
    if (!connection.ownerUserId) {
      for (const connector of custom ? [...ids, connection.serverUrl] : ids) {
        await resolveNotifications(deps, connection.orgId, {
          groupKey: adminAskKey(connection.orgId, { what: "connector", connector }, ""),
          kind: "admin_ask",
        }).catch(() => 0);
      }
    }
    const card = sql`${messages.meta}->'actionCard'`;
    const matches = sql`(${card}->'params'->>'connector' in (${sql.join(
      (ids.length ? ids : [""]).map((id) => sql`${id}`),
      sql`, `,
    )})${custom ? sql` or rtrim(lower(${card}->'params'->>'url'), '/') = ${key}` : sql``})`;
    const settled = await deps.db
      .update(messages)
      .set({
        meta: sql`jsonb_set(${messages.meta}, '{actionCard}', ${card} || ${JSON.stringify({
          connectedAt: new Date().toISOString(),
          connectionId: connection.id,
        })}::jsonb)`,
      })
      .where(
        and(
          eq(messages.orgId, connection.orgId),
          // By (channel_id, created_at): no index of messages starts with the workspace, so without its conversations
          // this read every workspace's week.
          inArray(
            messages.channelId,
            deps.db.select({ id: channels.id }).from(channels).where(eq(channels.orgId, connection.orgId)),
          ),
          // The messages' partitions: only the recent ones are read.
          gte(messages.createdAt, new Date(Date.now() - CARD_WAITS_MS)),
          eq(messages.authorType, "agent"),
          sql`${card}->>'kind' = 'connect_app'`,
          sql`not (${card} ? 'connectedAt')`,
          matches,
          connection.ownerUserId ? sql`${card}->>'forUserId' = ${connection.ownerUserId}` : sql`true`,
        ),
      )
      .returning();
    if (settled.length === 0) return 0;
    const [person] = connection.createdByUserId
      ? await deps.db.select({ name: users.name }).from(users).where(eq(users.id, connection.createdByUserId))
      : [];
    for (const message of settled) {
      if (deps.pubsub) await publishMessageCreated(deps.pubsub, messageView(message)).catch(() => {});
      // Whoever was asked to connect it from this card is answered.
      await resolveNotifications(deps, connection.orgId, {
        groupKey: adminAskKey(connection.orgId, { what: "connector", messageId: message.id }, ""),
        kind: "admin_ask",
      }).catch(() => 0);
      await resolveNotifications(deps, connection.orgId, { groupKey: cardAskGroup(message.id) }).catch(() => 0);
      if (!message.agentRunId) continue;
      const [run] = await deps.db
        .select()
        .from(agentRuns)
        .where(and(eq(agentRuns.orgId, connection.orgId), eq(agentRuns.id, message.agentRunId)));
      if (!run) continue;
      const [granted] = await deps.db
        .select({ id: agentScopes.id })
        .from(agentScopes)
        .where(
          and(
            eq(agentScopes.orgId, connection.orgId),
            eq(agentScopes.agentId, run.agentId),
            eq(agentScopes.connectionId, connection.id),
          ),
        )
        .limit(1);
      const who = `${person?.name ?? "A person"} connected it${connection.ownerUserId ? " as their own" : " for the team"}.`;
      const notice: Notice = {
        kind: "proposal_result",
        from: `Your card to connect ${connection.label}`,
        text: granted
          ? `${who} Its tools are yours now, at the levels people chose. Go on with what the person asked, using them.`
          : `${who} It isn't on you, so you can't use its tools yet: whoever manages you gives it to you on your page (Connectors). Tell the person this in one short line.`,
        refs: { messageId: message.id, runId: run.id, connectionId: connection.id },
      };
      const delivered = await deps.db.transaction((tx) => deliverNoticeToRun(tx, run, notice));
      await publishDelivery(deps.pubsub, delivered).catch(() => {});
    }
    return settled.length;
  } catch {
    return 0;
  }
}

/** Whether a connection is the app a Connect card names: its catalog entry, or a server at its address. */
export const isAppOf = (
  card: { connector: string | null; url: string | null },
  c: { connector: string; serverUrl: string },
) =>
  card.connector
    ? c.connector === card.connector || (isCustom(c) && presetOf(c)?.id === card.connector)
    : card.url !== null && serverKey(c.serverUrl) === serverKey(card.url);

/**
 * Connect cards still waiting in an inbox for an app that is connected and works: nothing told them as it did (its
 * tools couldn't be read then, or its sign-in came back by itself), and in the apps the card reads as connected, with
 * nothing left to press. Each settles as it would have. One whose tools can't be read yet only stops waiting on people:
 * its agent hears of it once there are tools to go on with. Most cards wait for an app nobody connected and stay, so
 * every one is read, `page` at a time.
 */
export async function settleMissedConnectCards(deps: { db: Database; pubsub?: PubSub }, page = 500): Promise<number> {
  const { db } = deps;
  const { notifications } = schema;
  const card = sql.raw(`m.meta->'actionCard'`);
  const since = new Date(Date.now() - CARD_WAITS_MS).toISOString();
  const waitingAfter = async (last: string | null) =>
    rowsOf<{ org_id: string; id: string; person: string | null; connector: string | null; url: string | null }>(
      await db.execute(sql`select distinct n.org_id, m.id, ${card}->>'forUserId' as person,
          ${card}->'params'->>'connector' as connector, ${card}->'params'->>'url' as url
        from ${notifications} n
        join ${messages} m on m.id = (n.source->>'messageId')::uuid and m.org_id = n.org_id and m.deleted_at is null
          and m.created_at > ${since}::timestamptz ${last ? sql`and m.id > ${last}::uuid` : sql``}
        where n.kind = 'change_request' and n.done_at is null and n.group_key like ${`${cardAskGroup("")}%`}
          and n.source->>'action' = 'connect_app'
        order by m.id limit ${page}`),
    );
  const connections = new Map<string, Awaited<ReturnType<typeof activeConnections>>>();
  let settled = 0;
  let open = await waitingAfter(null);
  while (open.length > 0) {
    for (const { org_id: orgId, id, person, ...app } of open) {
      const active = connections.get(orgId) ?? (await activeConnections(db, orgId));
      connections.set(orgId, active);
      const working = active.find(
        (c) =>
          c.status !== "needs_reconnect" &&
          !isOwnGitAccount(c) &&
          (!c.ownerUserId || c.ownerUserId === person) &&
          isAppOf(app, c),
      );
      if (!working) continue;
      const [tool] = isCustom(working)
        ? await db
            .select({ id: customTools.id })
            .from(customTools)
            .where(and(eq(customTools.connectionId, working.id), isNull(customTools.removedAt)))
            .limit(1)
        : [true];
      settled +=
        (tool ? await settleConnectCards(deps, working) : 0) ||
        (await resolveNotifications(deps, orgId, { groupKey: cardAskGroup(id) }));
    }
    open = open.length < page ? [] : await waitingAfter(open.at(-1)?.id ?? null);
  }
  return settled;
}
