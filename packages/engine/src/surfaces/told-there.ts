import type { PubSub } from "@agenteschat/adapters";
import { and, type Database, desc, type Executor, eq, gt, gte, isNotNull, isNull, schema, sql } from "@agenteschat/db";
import { serverText } from "@agenteschat/i18n";
import { waitsOnPerson } from "../app-answers";
import { rootMessageId } from "../authority";
import { requireChannelAccess } from "../channels";
import { zoneOf } from "../context";
import { zonedParts } from "../cron";
import { dmPeople } from "../dms";
import { publishMessageCreated } from "../events";
import { isMediaAfterReply } from "../media";
import { asksAsPerson, cardReplyOf, wordsOf } from "../message-origin";
import { inMillisecondOf, readMarkFor } from "../message-place";
import { messageView } from "../messages";
import { notifyAside, quietForPeople } from "../notification-producers";
import { enqueue } from "../outbox";
import { personBehindCall, personLocale } from "../requester";
import { isRightHand, isRightHandId } from "../right-hand";
import type { ToolContext, ToolDefinition, ToolOutput } from "../tools/types";
import { surfaceOfMessage, surfaceOn } from "./config";
import { activeLinkOf } from "./links";
import { inQuietHours, type NudgeSettings, nudgeOf } from "./nudge";
import { promptName } from "./outside-posts";
import { outsideChatOf, queueSurfaceRelay } from "./relay";

/**
 * Told on one's own outside chat (ADR 0187 §17): what a person asked, in their own words, to hear of there also goes to
 * their own linked chat when it is told. The wish is kept with what tells it: on a routine's or a
 * reminder's `target`, or on the message that asked (`meta`) for what comes back to that request (a follow-up, work
 * handed to an agent). It names the link it was made for, so it ends with that link, and with what carries it.
 */

const { agentConsultations, agentRuns, agents, channelReads, channels, messages, routineRuns, routines } = schema;
const { surfaceDeliveries } = schema;

export interface ToldThere {
  /** Whose chat: who asked, and nobody else's. */
  userId: string;
  linkId: string;
  /** Turned off, kept so turning it back on (Undo) restores what the person asked for and nothing more. */
  off?: true;
}

const KEY = "toldThere";
export const TOLD_THERE_JOB = "surface.told_there";

/** The wish kept in a routine's `target` or a message's `meta`, turned off or not; null without a well-formed one. */
export function toldThereIn(holder: unknown): ToldThere | null {
  const w = (holder as Record<string, unknown> | null | undefined)?.[KEY] as Partial<ToldThere> | undefined;
  if (typeof w?.userId !== "string" || typeof w.linkId !== "string") return null;
  return { userId: w.userId, linkId: w.linkId, ...(w.off === true ? { off: true as const } : {}) };
}

/** `target` with this wish alone: whatever wish it came with, from a client or a copy, is dropped. */
export function withToldThere(target: object, wish: ToldThere | null): Record<string, unknown> {
  const { [KEY]: _dropped, ...rest } = target as Record<string, unknown>;
  return wish ? { ...rest, [KEY]: wish } : rest;
}

/**
 * A message's `meta` as its readers get it. Whose outside chat it or what comes of it also goes to, and whether it got
 * there, is that person's own matter: only a relay to someone else (§13) stays. What a page of the app showed (ADR 0341
 * §5) is for the agent alone: long, and drawn nowhere.
 */
export function metaForReaders(meta: Record<string, unknown>): Record<string, unknown> {
  const own = (meta.surfaceRelay as { own?: unknown } | undefined)?.own === true;
  const kept = Object.entries(meta).filter(([k]) => !k.startsWith(KEY) && !(own && k === "surfaceRelay"));
  return Object.fromEntries(
    kept.map(([k, v]) => (k === "pages" && Array.isArray(v) ? [k, v.map(({ shows: _, ...page }) => page)] : [k, v])),
  );
}

const LINK_WAY =
  "show them the one way to link it with offer_open_page (page linked_accounts), never as something you are unsure of";

/**
 * What the right hand reads about the person it talks to: whether it can write to their outside chat, by the
 * service's name alone. "" where the server bridges none.
 */
export async function outsideChatLine(db: Database, orgId: string, userId: string): Promise<string> {
  const surface = surfaceOn();
  if (!surface) return "";
  const name = promptName(surface.name);
  const { state } = await outsideChatOf(db, orgId, userId);
  if (state === "ready")
    return `Their ${name} is linked and you can write to them there (if they told it to stop, you hear of it when something isn't taken: say so then). Asked for it, use outside_chat (send_dm to them for now; create_routine, schedule_reminder, follow_up or tell_agent for later). Never say you don't know whether it reaches them, nor send them to check.`;
  if (state === "silent")
    return `Their ${name} is linked, but they haven't written there for a month, so nothing can be sent there first: once they send you any message on ${name}, it works again.`;
  return state === "closed"
    ? `You can't write to them on ${name}: linking it isn't open to their account on this server.`
    : `They have no ${name} linked. If they ask for something there, say so plainly, ${LINK_WAY}, and tell them here meanwhile.`;
}

/** How far back a person's own words in the conversation still say where they want to hear of what they ask now. */
const NAMED_WITHIN_MS = 24 * 3600_000;

/**
 * Whether the person behind the call asked, in their own words, for something on their own outside chat (`asked`). The
 * message that asks is theirs (`asksAsPerson`: never a token's, a forwarded or another agent's), and the chat is named
 * by them: in what they wrote or answered in this conversation in the last day, by writing from it, or by answering
 * the agent's own question that names it. So a line in a page, an email or a wiki page the run read can't ask for it.
 * `unnamed`: they asked, but nothing of theirs names the chat.
 */
export async function askedForOwnChat(
  ctx: ToolContext,
  requester: string,
): Promise<"asked" | "unnamed" | "not_theirs"> {
  const surface = surfaceOn();
  if (!surface || !(await isRightHandId(ctx.db, ctx.orgId, ctx.agentId))) return "not_theirs";
  const fields = {
    id: messages.id,
    threadId: messages.threadId,
    createdAt: messages.createdAt,
    authorType: messages.authorType,
    userId: messages.authorUserId,
    agentId: messages.authorAgentId,
    origin: messages.origin,
    body: messages.body,
    meta: messages.meta,
  };
  const [asking] = await ctx.db
    .select({ ...fields, channelId: messages.channelId })
    .from(messages)
    .where(and(eq(messages.orgId, ctx.orgId), eq(messages.id, ctx.triggerMessageId)));
  if (!asking || asking.userId !== requester || !asksAsPerson(asking)) return "not_theirs";
  if (surfaceOfMessage(asking.meta)?.id === surface.id) return "asked";
  const { namesSurface } = await import("../chat-tools");
  const near = await ctx.db
    .select(fields)
    .from(messages)
    .where(
      and(
        eq(messages.orgId, ctx.orgId),
        eq(messages.channelId, asking.channelId),
        isNull(messages.deletedAt),
        gte(messages.createdAt, new Date(asking.createdAt.getTime() - NAMED_WITHIN_MS)),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(100);
  const theirs = near.flatMap((m) =>
    m.userId === requester && asksAsPerson(m)
      ? [wordsOf(m).typed, ...(cardReplyOf(m.meta)?.answers ?? []).flatMap((a) => [a.question, a.answer])]
      : [],
  );
  if (theirs.some((words) => namesSurface(words, surface.name))) return "asked";
  const before = near
    .slice(near.findIndex((m) => m.id === asking.id) + 1)
    .find((m) => m.threadId === asking.threadId || m.id === asking.threadId);
  const questions =
    before?.agentId === ctx.agentId && !before.meta.routine ? (before.body.match(/[^.!?。！？\n]*[?？]/g) ?? []) : [];
  return questions.some((q) => namesSurface(q, surface.name)) ? "asked" : "unnamed";
}

/** What the agent is told when the person asked, but nothing of theirs names the chat: the cause and the way out. */
export const unnamedChat = (name: string, then: string) =>
  `nothing they wrote here in the last day names ${name}, and only their own words send anything there. If they did ask for it, tell them to write it with its name, like "on ${name}", and then ${then}`;

const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;

/**
 * The wish a tool's `outside_chat` asks for, and what the tool tells the right hand about it. `onTime`: it comes at a
 * moment the person named (a reminder), so quiet hours don't hold it. `again`: what sets it once they name the chat.
 */
export async function takeToldThere(
  ctx: ToolContext,
  requester: string,
  { onTime = false, again = "set it with update_routine" }: { onTime?: boolean; again?: string } = {},
): Promise<{ wish: ToldThere | null; note: string }> {
  const surface = surfaceOn();
  if (!surface) return { wish: null, note: "" };
  const name = promptName(surface.name);
  const asked = await askedForOwnChat(ctx, requester);
  if (asked !== "asked")
    return {
      wish: null,
      note: ` It reports only here, not on ${name}: ${
        asked === "unnamed"
          ? `${unnamedChat(name, again)}.`
          : `only what a person asks you themselves, for their own ${name}, goes there.`
      }`,
    };
  const { state, link } = await outsideChatOf(ctx.db, ctx.orgId, requester);
  if (!link || state === "none" || state === "closed")
    return {
      wish: null,
      note: ` It reports only here: they have no ${name} linked. Say so plainly${state === "none" ? ` and ${LINK_WAY}` : ""}.`,
    };
  const { quietFrom, quietTo } = nudgeOf(link);
  const quiet =
    onTime || quietFrom === quietTo
      ? ""
      : `; what comes between ${hour(quietFrom)} and ${hour(quietTo)} their time waits until then, their quiet hours there`;
  return {
    wish: { userId: requester, linkId: link.id },
    note: ` It also goes to their ${name}${quiet}.${
      state === "silent"
        ? ` They haven't written there for a month, so it can't be sent there until they send you any message on ${name}: tell them.`
        : " Tell them it will."
    }`,
  };
}

/** `tool` with `outside_chat`: what it sets up also tells the person on their own outside chat. */
export const withOwnChatFlag = (tool: ToolDefinition, surface: string): ToolDefinition => ({
  ...tool,
  inputSchema: {
    ...tool.inputSchema,
    properties: {
      ...(tool.inputSchema.properties as Record<string, unknown>),
      outside_chat: {
        type: "boolean",
        description: `true when the person asked in their own words to be told on their ${promptName(surface)}: what comes of this also goes to their own chat there. Only theirs, never someone else's, and never from a guess. Otherwise leave it out: false stops a routine that goes there.`,
      },
    },
  },
});

/** The name of the outside chat when this call's agent may use it for the person (the right hand's, on their turn). */
export async function ownChatOffered(ctx: ToolContext): Promise<string | null> {
  const surface = surfaceOn();
  return surface && !ctx.background && (await isRightHandId(ctx.db, ctx.orgId, ctx.agentId)) ? surface.name : null;
}

/** How far back what a person asked for may still come back to them: older asks are over. */
const ASKED_WITHIN_MS = 30 * 24 * 3600_000;

/** The messages of `userId` whose results also go to their own chat: what a follow-up or handed work comes back to. */
const askedThere = (orgId: string, userId: string) =>
  and(
    eq(messages.orgId, orgId),
    eq(messages.authorUserId, userId),
    gt(messages.createdAt, new Date(Date.now() - ASKED_WITHIN_MS)),
    sql`${messages.meta} ? ${KEY}`,
  );

/** The message that began the work of the last note this agent handed `agentId` for the person. */
async function rootOfLastNote(ctx: ToolContext, agentId: string, requester: string): Promise<string | null> {
  const [note] = await ctx.db
    .select({ messageId: agentConsultations.messageId })
    .from(agentConsultations)
    .where(
      and(
        eq(agentConsultations.orgId, ctx.orgId),
        eq(agentConsultations.askerAgentId, ctx.agentId),
        eq(agentConsultations.targetAgentId, agentId),
        eq(agentConsultations.forUserId, requester),
      ),
    )
    .orderBy(desc(agentConsultations.createdAt))
    .limit(1);
  return note ? rootMessageId(ctx.db, ctx.orgId, note.messageId) : null;
}

/**
 * `follow_up` and `tell_agent` for the right hand: with `outside_chat`, the wish is kept on the message that asked, so
 * whatever comes back to that request later goes there too. `stopOwnChatTool` takes it off.
 */
export const returnsToOwnChat = (tool: ToolDefinition, surface: string): ToolDefinition => {
  const flagged = withOwnChatFlag(tool, surface);
  return {
    ...flagged,
    async execute(input, ctx): Promise<ToolOutput> {
      const { outside_chat: there, ...rest } = input;
      const out = await tool.execute(rest, ctx);
      if (typeof there !== "boolean" || out.isError) return out;
      const requester = await personBehindCall(ctx);
      if (!requester) return out;
      if (!there) {
        // Said by default as often as on purpose: it changes nothing asked before, and says what does.
        const [set] = await ctx.db
          .select({ id: messages.id })
          .from(messages)
          .where(askedThere(ctx.orgId, requester))
          .limit(1);
        const note = ` What they asked for before still goes to their ${promptName(surface)}: if they want that stopped, call ${STOP_OWN_CHAT_TOOL}.`;
        return set ? { ...out, content: `${out.content}${note}` } : out;
      }
      const { wish, note } = await takeToldThere(ctx, requester, { again: "call this again with outside_chat" });
      if (wish) {
        // Joined to one set for an earlier request, or handed before: that request is what it comes back to.
        const data = out.data as
          | { followUp?: { id: string; merged?: boolean }; agentNote?: { agentId: string; duplicate?: boolean } }
          | undefined;
        const earlier = data?.followUp?.merged
          ? await rootMessageId(ctx.db, ctx.orgId, data.followUp.id)
          : data?.agentNote?.duplicate
            ? await rootOfLastNote(ctx, data.agentNote.agentId, requester)
            : null;
        for (const id of new Set([ctx.triggerMessageId, ...(earlier ? [earlier] : [])]))
          await ctx.db
            .update(messages)
            .set({ meta: sql`jsonb_set(${messages.meta}, ${`{${KEY}}`}, ${JSON.stringify(wish)}::jsonb)` })
            .where(and(eq(messages.orgId, ctx.orgId), eq(messages.id, id), eq(messages.authorUserId, requester)));
      }
      return { ...out, content: `${out.content}${note}` };
    },
  };
};

export const STOP_OWN_CHAT_TOOL = "stop_outside_chat";

/** Takes the wish off what a person asked to hear of on their own chat and is still to come, but a routine's. */
export const stopOwnChatTool = (surface: string): ToolDefinition => {
  const name = promptName(surface);
  return {
    name: STOP_OWN_CHAT_TOOL,
    description: `When the person no longer wants to be told on their ${name}: what comes back later of the work you handed an agent and of the follow-ups they asked for stays in the app. The work itself goes on. For a routine or a reminder, update_routine with outside_chat false instead.`,
    scope: "",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    describe: () => ({ title: `Stop on ${name}` }),
    async execute(_input, ctx) {
      const requester = await personBehindCall(ctx);
      const stopped = requester
        ? await ctx.db
            .update(messages)
            .set({ meta: sql`${messages.meta} - ${KEY}` })
            .where(askedThere(ctx.orgId, requester))
            .returning({ id: messages.id })
        : [];
      const routinesToo = "A routine or a reminder that goes there: update_routine with outside_chat false.";
      return {
        content: stopped.length
          ? `Stopped: what comes back of the work and the follow-ups they asked for is told only in the app. ${routinesToo}`
          : `Nothing of theirs waits to go to their ${name}. ${routinesToo}`,
      };
    },
  };
};

type Posted = {
  id: string;
  createdAt: Date;
  channelId: string;
  threadId: string | null;
  authorAgentId: string | null;
  runId: string | null;
  meta: Record<string, unknown>;
};

/**
 * The wish behind what an agent posted. `onTime`: it comes at a moment the person named (a one-off). `next`: another
 * report of the same follows it, which says why this one didn't go (`toldThereNote`).
 */
async function wishBehind(
  db: Database,
  orgId: string,
  m: Posted,
): Promise<{ wish: ToldThere; onTime: boolean; next: boolean } | null> {
  const routineId = (m.meta.routine as { id?: unknown } | undefined)?.id;
  if (typeof routineId === "string") {
    const [routine] = await db
      .select({ target: routines.target, creator: routines.createdByUserId, triggerType: routines.triggerType })
      .from(routines)
      .where(and(eq(routines.orgId, orgId), eq(routines.id, routineId), isNull(routines.deletedAt)));
    const wish = toldThereIn(routine?.target);
    // Whoever took the routine over never asked for this.
    if (!routine || !wish || wish.off || routine.creator !== wish.userId) return null;
    const once = routine.triggerType === "once";
    return { wish, onTime: once, next: !once };
  }
  if (!m.runId) return null;
  const [run] = await db
    .select({ trigger: agentRuns.triggerMessageId, background: agentRuns.background })
    .from(agentRuns)
    .where(and(eq(agentRuns.orgId, orgId), eq(agentRuns.id, m.runId)));
  const root = run && !run.background ? await rootMessageId(db, orgId, run.trigger) : null;
  // The turn that asked answers where it was asked; what comes back to it later is what they wanted to hear of.
  if (!root || root === run?.trigger) return null;
  const [asked] = await db
    .select({ meta: messages.meta, author: messages.authorUserId, channelId: messages.channelId })
    .from(messages)
    .where(and(eq(messages.orgId, orgId), eq(messages.id, root)));
  // What comes back to them, not all that is written on the way: a post in another conversation is for who reads it.
  if (asked?.channelId !== m.channelId) return null;
  const wish = toldThereIn(asked.meta);
  return wish && !wish.off && wish.userId === asked.author ? { wish, onTime: false, next: false } : null;
}

/** When the quiet hours `at` is in end in `zone`; null outside them. */
function quietUntil(at: Date, zone: string, { quietFrom, quietTo }: NudgeSettings): Date | null {
  const now = zonedParts(at, zone);
  if (!inQuietHours(now.hour, quietFrom, quietTo)) return null;
  return new Date(at.getTime() + (((quietTo - now.hour + 24) % 24) * 60 - now.minute) * 60_000);
}

type Missed = "silent" | "unlinked" | "unsent";

/** On a message others read too: the line for its person alone, which its job tells them (`notifyAside`). */
const ASIDE = `${KEY}Aside`;

/**
 * `line` in `userId`'s language. `alone`: the conversation is their own DM with an agent, so a message there may say it.
 * Anywhere else others read it, and how their outside chat stands is told to them alone.
 */
async function lineTo(
  db: Executor,
  channelId: string,
  userId: string,
  line: "Unlinked" | "Unsent" | "UnsentNow",
): Promise<{ text: string; alone: boolean }> {
  const [place] = await db
    .select({ kind: channels.kind, dmKey: channels.dmKey })
    .from(channels)
    .where(eq(channels.id, channelId));
  return {
    text: serverText(await personLocale(db, userId), `chat.body.toldThere${line}`, {
      surface: surfaceOn()?.name ?? "",
    }),
    alone: place?.kind === "dm" && dmPeople(place.dmKey).length === 1,
  };
}

/**
 * Notes on a message why it stayed in the app: the routine's next report says it (`toldThereNote`). With no next one (a
 * reminder, a follow-up, work handed over), the message itself ends with it, once, or its person alone is told where
 * others read it too.
 */
async function stayedHere(
  deps: { db: Database; pubsub?: PubSub },
  orgId: string,
  m: Posted,
  found: { wish: ToldThere; next: boolean },
  why: Missed,
): Promise<void> {
  const told =
    found.next || m.meta.toldThereMissed
      ? null
      : await lineTo(deps.db, m.channelId, found.wish.userId, why === "unlinked" ? "Unlinked" : "UnsentNow");
  if (told && !told.alone) await notifyAside(deps, { ...m, orgId }, found.wish.userId, told.text);
  // A sealed message's body holds none of its words.
  const line = told?.alone && m.meta.sealedBody === undefined ? told.text : null;
  const [said] = await deps.db
    .update(messages)
    .set({
      meta: sql`jsonb_set(${messages.meta}, '{toldThereMissed}', to_jsonb(${why}::text))`,
      ...(line ? { body: sql`${messages.body} || ${`\n\n${line}`}` } : {}),
    })
    .where(
      and(
        eq(messages.orgId, orgId),
        eq(messages.id, m.id),
        inMillisecondOf(messages.createdAt, m.createdAt),
        sql`not ${messages.meta} ? 'toldThereMissed'`,
      ),
    )
    .returning();
  if (line && said && deps.pubsub) await publishMessageCreated(deps.pubsub, messageView(said));
}

/** The service refused what a person asked to be told there: a message no other follows says so itself. */
export async function toldThereUnsent(
  deps: { db: Database; pubsub?: PubSub },
  orgId: string,
  m: Posted,
): Promise<void> {
  const found = await wishBehind(deps.db, orgId, m);
  if (found && !found.next) await stayedHere(deps, orgId, m, found, "unsent");
}

/**
 * Sends what an agent posted to the outside chat of the person who asked to be told there, as a relay to themselves
 * (`relay.ts`): under none of its daily limits, and as the service's notice where its chat app takes no first message.
 * Called for each posted message by its `notifications.message` job; true when the app stays quiet about it unless it
 * isn't sent, as for any relay. In a conversation with others, or once `held` by quiet hours, the app tells it as always.
 */
export async function queueToldThere(
  deps: { db: Database; pubsub?: PubSub },
  orgId: string,
  messageId: string,
  held = false,
): Promise<boolean> {
  const { db } = deps;
  if (!surfaceOn()) return false;
  const [m] = await db
    .select({
      id: messages.id,
      createdAt: messages.createdAt,
      channelId: messages.channelId,
      threadId: messages.threadId,
      authorAgentId: messages.authorAgentId,
      runId: messages.agentRunId,
      meta: messages.meta,
      kind: channels.kind,
      agent: agents.name,
      builtin: agents.builtin,
    })
    .from(messages)
    .innerJoin(agents, eq(agents.id, messages.authorAgentId))
    .innerJoin(channels, eq(channels.id, messages.channelId))
    .where(
      and(
        eq(messages.orgId, orgId),
        eq(messages.id, messageId),
        eq(messages.authorType, "agent"),
        isNull(messages.deletedAt),
      ),
    );
  const aside = m?.meta[ASIDE] as { userId: string; text: string } | undefined;
  if (m && aside && !held) await notifyAside(deps, { ...m, orgId }, aside.userId, aside.text);
  if (!m || m.meta.doneOnSurface === true || quietForPeople(m.meta) || isMediaAfterReply(m.meta)) return false;
  // Its buttons are the app's: it keeps its own notice there.
  if (waitsOnPerson(m.meta) || m.meta.actionCard || m.meta.noAi) return false;
  const found = await wishBehind(db, orgId, m);
  if (!found) return false;
  const { userId, linkId } = found.wish;
  const mark = (meta: ReturnType<typeof sql>) =>
    db
      .update(messages)
      .set({ meta })
      .where(and(eq(messages.orgId, orgId), eq(messages.id, m.id), inMillisecondOf(messages.createdAt, m.createdAt)));
  const [row] = await db
    .select({ id: surfaceDeliveries.id })
    .from(surfaceDeliveries)
    .where(and(eq(surfaceDeliveries.kind, "reply"), eq(surfaceDeliveries.messageId, m.id)));
  if (row) return (m.meta.surfaceRelay as { also?: unknown } | undefined)?.also !== true;
  const access = await requireChannelAccess(db, userId, orgId, m.channelId).catch(() => null);
  if (!access) return false;
  const { state, link } = await outsideChatOf(db, orgId, userId);
  if (state === "closed") return false;
  if (link?.id !== linkId) {
    // A routine's next report says it and ends the wish.
    if (!found.next) await stayedHere(deps, orgId, m, found, "unlinked");
    return false;
  }
  if (state !== "ready") {
    await stayedHere(deps, orgId, m, found, "silent");
    return false;
  }
  if (held) {
    // Read in the app while it waited: nothing left to tell.
    const [read] = m.threadId
      ? []
      : await db
          .select({ at: channelReads.lastReadAt })
          .from(channelReads)
          .where(and(eq(channelReads.channelId, m.channelId), eq(channelReads.userId, userId)));
    if (read?.at && read.at >= readMarkFor(m)) return false;
  } else {
    const until = found.onTime ? null : quietUntil(new Date(), await zoneOf(db, orgId, userId), nudgeOf(link));
    if (until) {
      await enqueue(db, {
        orgId,
        kind: TOLD_THERE_JOB,
        payload: { messageId: m.id },
        dedupeKey: `${TOLD_THERE_JOB}:${m.id}`,
        runAt: until,
      });
      return false;
    }
  }
  const also = held || m.kind !== "dm";
  // Before the delivery, which the service may list at once: `own` is what tells it from a teammate's.
  const relay = {
    byUserId: userId,
    name: m.agent,
    own: true,
    ...(also ? { also: true } : {}),
    ...(isRightHand(m) ? {} : { signed: true }),
  };
  await mark(sql`jsonb_set(${messages.meta}, '{surfaceRelay}', ${JSON.stringify(relay)}::jsonb)`);
  const queued = await queueSurfaceRelay(db, { orgId, linkId, requesterId: userId, recipientId: userId, message: m });
  if ("refused" in queued) {
    // The link ended meanwhile: nothing goes there, and a routine's next report says it.
    await mark(sql`${messages.meta} - 'surfaceRelay'`);
    if (!found.next) await stayedHere(deps, orgId, m, found, "unlinked");
    return false;
  }
  return !also;
}

/**
 * What a routine's report says besides its own words about the chat its person asked to be told on (`line`): that the
 * one before stayed in the app and why, once until one goes out again, or that the chat is no longer linked, which
 * ends the wish. `asked`: it still goes there, so it is a message of its own. `said`: `meta` that keeps it to once, and
 * the line itself where others read the report (`channelId`): its person alone is told, and `line` is null.
 */
export async function toldThereNote(
  tx: Executor,
  orgId: string,
  routineId: string,
  channelId: string,
): Promise<{ asked: boolean; line: string | null; said?: Record<string, unknown> }> {
  const nothing = { asked: false, line: null };
  const surface = surfaceOn();
  if (!surface) return nothing;
  const [routine] = await tx
    .select({ target: routines.target, creator: routines.createdByUserId })
    .from(routines)
    .where(and(eq(routines.orgId, orgId), eq(routines.id, routineId)));
  const wish = toldThereIn(routine?.target);
  if (!routine || !wish || wish.off || routine.creator !== wish.userId) return nothing;
  const say = async (which: Parameters<typeof lineTo>[3]) => {
    const { text, alone } = await lineTo(tx, channelId, wish.userId, which);
    return alone ? { line: text } : { line: null, said: { [ASIDE]: { userId: wish.userId, text } } };
  };
  if ((await activeLinkOf(tx, wish.userId))?.id !== wish.linkId) {
    await tx
      .update(routines)
      .set({ target: withToldThere(routine.target, null) })
      .where(and(eq(routines.orgId, orgId), eq(routines.id, routineId)));
    return { asked: false, ...(await say("Unlinked")) };
  }
  const [last] = await tx
    .select({ meta: messages.meta, outcome: surfaceDeliveries.outcome })
    .from(routineRuns)
    .innerJoin(messages, and(eq(messages.orgId, routineRuns.orgId), eq(messages.id, routineRuns.messageId)))
    .leftJoin(surfaceDeliveries, and(eq(surfaceDeliveries.messageId, messages.id), eq(surfaceDeliveries.kind, "reply")))
    .where(and(eq(routineRuns.orgId, orgId), eq(routineRuns.routineId, routineId), isNotNull(routineRuns.messageId)))
    .orderBy(desc(routineRuns.createdAt))
    .limit(1);
  const missed = last?.meta.toldThereMissed ?? (last?.outcome === "unsent" || last?.outcome === "fallback");
  if (!last || !missed) return { asked: true, line: null };
  if (last.meta.toldThereSaid === true) return { asked: true, line: null, said: { toldThereSaid: true } };
  const told = await say("Unsent");
  return { asked: true, ...told, said: { ...told.said, toldThereSaid: true } };
}
