import { useAgentAccess, useConnections } from "../api/queries";
import type { Routine } from "../api/types";
import { TELEGRAM_EVENT } from "./routines";

export const TELEGRAM_APP = "telegram";

export const hearsTelegram = (r: Pick<Routine, "trigger"> | undefined) =>
  r?.trigger.type === "event" && r.trigger.event === TELEGRAM_EVENT;

/** What keeps a routine that waits on Telegram from starting, as the server says it; nothing while it is paused. */
export const telegramTrouble = (r: Pick<Routine, "active" | "trigger">) =>
  (r.active && r.trigger.type === "event" && r.trigger.lacks) || null;

/**
 * What a routine that waits on a Telegram message still lacks: a bot (the team's or its creator's own), or its agent's
 * access to one. Null: nothing, or not known yet. On someone else's routine (`theirs`) only the team's bots count: the
 * viewer's own never starts it, and the creator's own isn't listed to the viewer, so what a saved one lacks is the
 * server's word.
 */
export function useTelegramLacks(
  orgId: string,
  agentId: string,
  { picked, routine, me }: { picked: boolean; routine: Routine | undefined; me: string | null | undefined },
): "bot" | "access" | null {
  const theirs = routine !== undefined && routine.createdByUserId !== me;
  const connections = useConnections(orgId);
  const bots = connections.data?.filter((c) => c.connector === TELEGRAM_APP && !(theirs && c.ownerUserId));
  const access = useAgentAccess(orgId, agentId, picked && Boolean(agentId && bots?.length));
  if (theirs && routine.trigger.type === "event" && hearsTelegram(routine)) return routine.trigger.lacks ?? null;
  if (!bots) return null;
  if (bots.length === 0) return "bot";
  if (!access.data) return null;
  const reads = access.data.connectors.some(
    (c) =>
      bots.some((bot) => bot.id === c.connectionId) &&
      c.scopes.some((s) =>
        s.tools.some((tool) => tool.name.endsWith("_read_messages") && ["granted", "inherited"].includes(tool.state)),
      ),
  );
  return reads ? null : "access";
}
