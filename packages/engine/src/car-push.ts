import { and, asc, type Database, desc, eq, gt, inArray, isNull, or, schema, sql } from "@agenteschat/db";
import { serverText } from "@agenteschat/i18n";
import { waitsOnPersonSql } from "./app-answers";
import { atLeast } from "./calls/types";
import { isConfidential } from "./confidential";
import { fileNamesOf, previewMeta, readableBody, snippetOf } from "./message-preview";
import { quietNoticeSql } from "./notices";
import type { NotificationActor, NotificationLatest, NotificationSource } from "./notifications";
import { PUSH_BODY_MAX, type PushLocale } from "./push-messages";
import { SPOKEN_MAX, spoken, unsaidIn } from "./spoken";

const { agentQuestions, agents, channelMembers, messages, organizationMembers, users } = schema;

/**
 * What a car needs of a push (ADR 0354). Android Auto has no screen of ours: it reads the phone's notification aloud
 * and takes the answer by voice, so the push carries the message whole, as it is said, beside the one line a lock
 * screen shows.
 */

/**
 * The Android app's first release that reads `spoken` from a push. No release does yet, so this stands above any: the
 * release that brings it puts its own version here. Any other phone gets its title and line alone.
 */
export const ANDROID_READS_ALOUD_SINCE = "999.0.0";

/** This phone's car says the message whole, so its push carries it. */
export const phoneReadsAloud = (phone: { platform: string; appVersion: string | null }) =>
  phone.platform === "android" && atLeast(phone.appVersion, ANDROID_READS_ALOUD_SINCE);

/** Said to a person and answered in words. A request that has to be seen or decided (an approval) isn't. */
const SAID = new Set(["dm", "mention", "agent_reply", "thread_reply", "agent_question"]);

/**
 * What an ask may come to that no words answer. Whoever asked from the car hears that much, since they hear nothing
 * else of it: to anyone else these are the phone's, as they always were.
 */
const CAME_TO: Partial<Record<string, string>> = {
  approval: "car.sayReadFirst",
  secret_request: "car.sayLater",
  browser_handoff: "car.sayLater",
  run_failed: "channel.runFailedNoReason",
};

/** What a push relay passes on of a push's data (`PUSH_RELAY_LIMITS`), less the ids every push carries. */
const PUSH_SPOKEN_BYTES = 1200;

/** Somebody who spoke from the car this long ago still waits for the answer with nothing to look at. */
const ALOUD_FOR_MS = 30 * 60_000;

export interface CarPush {
  /** They spoke from the car in this conversation, last and a while ago: an answer there is worth waking the phone. */
  aloud: boolean;
  /** The message this is about, and its line on a lock screen. */
  messageId: string;
  line: string | null;
  /** The message as a voice reads it. Null: the push's own line says all there is. */
  spokenIn(locale: PushLocale): string | null;
}

/** Whose an `@handle` is in a conversation: a voice says the name. */
async function namesIn(db: Database, orgId: string, channelId: string) {
  const rows = await db
    .select({
      person: users.name,
      personHandle: organizationMembers.handle,
      agent: agents.name,
      agentHandle: agents.handle,
    })
    .from(channelMembers)
    .leftJoin(users, eq(users.id, channelMembers.userId))
    .leftJoin(
      organizationMembers,
      and(eq(organizationMembers.orgId, channelMembers.orgId), eq(organizationMembers.userId, channelMembers.userId)),
    )
    .leftJoin(agents, eq(agents.id, channelMembers.agentId))
    .where(and(eq(channelMembers.orgId, orgId), eq(channelMembers.channelId, channelId)));
  const names = new Map<string, string>();
  for (const r of rows) if (r.agentHandle && r.agent) names.set(r.agentHandle.toLowerCase(), r.agent);
  for (const r of rows) if (r.personHandle && r.person) names.set(r.personHandle.toLowerCase(), r.person);
  return (handle: string) => names.get(handle.toLowerCase()) ?? null;
}

/** A question as a voice asks it, with its ready answers. */
function questionSaid(locale: PushLocale, question: { text: string; choices: readonly string[] | null }) {
  const words = (text: string, max: number) => spoken(text, { max }).text.replace(/\n+/g, " ");
  const options = (question.choices ?? []).map((c) => words(c, 80).replace(/[.…]+$/, "")).filter(Boolean);
  return [
    words(question.text, 400),
    options.length > 0 ? serverText(locale, "car.sayOptions", { options: options.join("; ") }) : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const bytesOf = (text: string) => Buffer.byteLength(JSON.stringify(text));

/** A message as it is said, with the sentence that tells what of it isn't, within what a push takes. */
function saidWithin(
  body: string,
  locale: PushLocale,
  { files, nameOf }: { files: number; nameOf: (handle: string) => string | null },
): string {
  for (let max = SPOKEN_MAX; ; ) {
    const { text, unsaid } = spoken(body, { max, nameOf });
    const note = unsaidIn(locale, unsaid, files);
    const whole = [text, note].filter(Boolean).join("\n");
    const bytes = bytesOf(whole);
    if (bytes <= PUSH_SPOKEN_BYTES) return whole;
    // A script of three bytes a letter has room for a third of the letters.
    max = Math.floor(Math.min(max * 0.9, (max * PUSH_SPOKEN_BYTES) / bytes));
  }
}

/** What came after a message in the conversation of a notice, from whoever the notice names, in order. */
function saidAfter(
  db: Database,
  row: { orgId: string; actors: NotificationActor[]; source: NotificationSource },
  since: string,
) {
  const { channelId = "", threadId } = row.source;
  const idsOf = (type: NotificationActor["type"]) => row.actors.flatMap((a) => (a.type === type ? [a.id] : []));
  return db
    .select({
      id: messages.id,
      body: messages.body,
      meta: messages.meta,
      by: sql<string>`coalesce(${agents.name}, ${users.name}, '')`,
    })
    .from(messages)
    .leftJoin(agents, eq(agents.id, messages.authorAgentId))
    .leftJoin(users, eq(users.id, messages.authorUserId))
    .where(
      and(
        eq(messages.orgId, row.orgId),
        eq(messages.channelId, channelId),
        threadId ? eq(messages.threadId, threadId) : isNull(messages.threadId),
        isNull(messages.deletedAt),
        or(inArray(messages.authorAgentId, idsOf("agent")), inArray(messages.authorUserId, idsOf("user"))),
        sql`${messages.createdAt} > (select h.created_at from messages h where h.org_id = ${row.orgId}::uuid and h.id = ${since}::uuid)`,
        sql`not ${quietNoticeSql(sql`${messages.meta}`)}`,
        sql`not ${waitsOnPersonSql(sql`${messages.meta}`)}`,
      ),
    )
    .orderBy(asc(messages.createdAt))
    .limit(SAID_AFTER_MAX);
}

/** More than a voice says of them at once. */
const SAID_AFTER_MAX = 20;

/**
 * Null for a push about something else than what somebody said to this person, or whose message is gone. Answers of one
 * conversation share a row, which has the newest of them by the time a push goes: whoever asked from the car hears each
 * once, by the message its push was queued for (`told`). `since`: they heard up to that message, and hear the rest.
 */
export async function carPushOf(
  db: Database,
  row: {
    orgId: string;
    userId: string;
    kind: string;
    actors: NotificationActor[];
    source: NotificationSource;
    latest: NotificationLatest;
  },
  now: Date,
  { told, since }: { told?: string; since?: string } = {},
): Promise<CarPush | null> {
  const { channelId, threadId, issueNumber } = row.source;
  const cameTo = CAME_TO[row.kind];
  // A task's comment is answered on the task, which has a page and no voice.
  if ((!SAID.has(row.kind) && !cameTo) || !channelId || !row.source.messageId || issueNumber) return null;
  const aloud = await spokeAloud(db, row.orgId, row.userId, { channelId, threadId: threadId ?? null }, now);
  if (cameTo) {
    const id = row.actors.find((a) => a.type === "agent")?.id;
    if (!aloud || !id) return null;
    const [agent] = await db
      .select({ name: agents.name })
      .from(agents)
      .where(and(eq(agents.orgId, row.orgId), eq(agents.id, id)));
    const name = agent?.name ?? "";
    return {
      aloud,
      messageId: row.source.messageId,
      line: null,
      spokenIn: (locale) => serverText(locale, cameTo, { name, agent: name }),
    };
  }
  const about = (aloud && told) || row.source.messageId;
  const said = since
    ? await saidAfter(db, row, since)
    : await db
        .select({ id: messages.id, body: messages.body, meta: messages.meta, by: sql<string>`''` })
        .from(messages)
        .where(and(eq(messages.orgId, row.orgId), eq(messages.id, about), isNull(messages.deletedAt)));
  const messageId = said.at(-1)?.id;
  if (!messageId) return null;
  const nothing: CarPush = { aloud, messageId, line: null, spokenIn: () => null };
  // Nothing of a confidential thread leaves in a push, and words the server wrote are said by the push's own line. The
  // notice itself keeps no word of what must stay in the app.
  const open = said.filter(({ body, meta }) => !isConfidential(meta) && !previewMeta(meta) && readableBody(body, meta));
  if (open.length === 0 || !row.latest.text?.trim()) return nothing;
  if (row.kind === "agent_question") {
    const [question] = await db
      .select({ text: agentQuestions.text, choices: agentQuestions.choices })
      .from(agentQuestions)
      .where(
        and(
          eq(agentQuestions.orgId, row.orgId),
          eq(agentQuestions.messageId, messageId),
          eq(agentQuestions.kind, "question"),
        ),
      );
    return question ? { ...nothing, spokenIn: (locale) => questionSaid(locale, question) } : nothing;
  }
  const several = new Set(open.map((m) => m.by)).size > 1;
  const words = open.map((m) => `${several ? `${m.by}: ` : ""}${readableBody(m.body, m.meta)}`);
  const body = words.join("\n\n");
  const nameOf = body.includes("@") ? await namesIn(db, row.orgId, channelId) : () => null;
  const files = open.reduce((n, m) => n + fileNamesOf(m.meta).length, 0);
  return {
    aloud,
    messageId,
    line: snippetOf(words.at(-1) ?? "", PUSH_BODY_MAX),
    spokenIn: (locale) => saidWithin(body, locale, { files, nameOf }) || null,
  };
}

/** Whether the last thing this person said in a conversation, a while ago, was said from the car (`meta.aloud`). */
export async function spokeAloud(
  db: Database,
  orgId: string,
  userId: string,
  place: { channelId: string; threadId: string | null },
  now: Date,
): Promise<boolean> {
  const [last] = await db
    .select({ aloud: sql<boolean>`coalesce(${messages.meta}->>'aloud', '') = 'true'` })
    .from(messages)
    .where(
      and(
        eq(messages.orgId, orgId),
        eq(messages.channelId, place.channelId),
        eq(messages.authorUserId, userId),
        isNull(messages.deletedAt),
        gt(messages.createdAt, new Date(now.getTime() - ALOUD_FOR_MS)),
        // An agent may answer a channel's message in the thread under it.
        place.threadId
          ? or(eq(messages.threadId, place.threadId), eq(messages.id, place.threadId))
          : isNull(messages.threadId),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return last?.aloud === true;
}
