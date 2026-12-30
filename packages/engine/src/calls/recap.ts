import type { PubSub } from "@agenteschat/adapters";
import { cutAtWord } from "@agenteschat/adapters/redact";
import { and, asc, type Database, type Executor, eq, isNotNull, isNull, or, schema, sql } from "@agenteschat/db";
import { serverText } from "@agenteschat/i18n";
import { requireChannelAccess } from "../channels";
import { safeZone, zoneOf } from "../context";
import { personAgentDmKey } from "../dms";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { publishChannelEvent, publishMessageCreated } from "../events";
import { clockOf, clockSeconds, genderLine, utcDayMs } from "../format";
import type { ModelGateway, ServerModel } from "../gateway";
import { createIssue, type IssueInput, type IssueSource } from "../issues";
import { insertMessage, messageView } from "../messages";
import { fold } from "../names-in";
import { can } from "../organizations";
import { BusyJobError, PermanentJobError } from "../outbox";
import { personLocale } from "../requester";
import { enqueueIndex } from "../search";
import { AUDIENCE_MAX } from "../task-access";
import { callVocabulary } from "./bridge";
import { senderOf } from "./calendar-joins";
import { callPerson, callRoomTitle, callsOnOwnAi, MEETING_NAME, meetingIdentity, voiceConfigUnread } from "./calls";
import { refusalOf } from "./meeting-invites";
import { meetingPeople, outsideLine } from "./meeting-people";
import { MEETING_PLATFORM } from "./meetings";
import { agentCallMeta, writeAnsweredLine } from "./missed-line";
import { callRecapOf } from "./recap-text";
import { recapRecordings } from "./recordings";
import { visitedPerson } from "./seats";
import { type CallOwner, type CallRecapCard, type CallRecapItem, UTTERANCE_MARKS, type UtteranceMark } from "./types";
import { type CannotWrite, type VoiceAiDeps, type WrittenAsk, writeOnOwnAi } from "./voice-ai";

const {
  calls,
  calendarAttendees,
  calendarEvents,
  callMeetings,
  callParticipants,
  callUtterances,
  channelMembers,
  channels,
  agents,
  issues,
  meetingInvites,
  organizationMembers,
  users,
  messages,
} = schema;

/** Fewer words than this and there is nothing to sum up, unless an agent answered someone (`worthARecap`). */
export const RECAP_MIN_WORDS = 40;
/** A question and its answer: below this, an exchange with an agent is a greeting. */
const ANSWERED_MIN_WORDS = 8;
/** People nobody recognised a card names, of a meeting that says hundreds came. */
const OUTSIDERS = 100;
/** About three hours of talk, and what a model with room for 128,000 tokens can still read with its answer. */
const TRANSCRIPT_CHARS = 200_000;
/** Every distinct problem, ask or to-do a call raises: a long working call raises dozens. */
const RECAP_ITEMS = 40;
/**
 * Room for the card's JSON, then twice that once: an hour's call filled 3,000 tokens, and a card cut off there is no
 * card at all.
 */
const RECAP_TOKENS = [8000, 16_000] as const;
/** How long after its call a recap waits for an agent's AI that comes back: a plan's limit of five hours, and some. */
export const RECAP_WAIT_MS = 6 * 3600_000;
/** How often it looks meanwhile: a tenth of the wait so far, within these. */
const RECAP_LOOK_MS = { min: 15_000, max: 10 * 60_000 };
/** How soon the voice service's switch is asked for again, where it was never read. */
const UNREAD_LOOK_MS = 30_000;
/** How long a press may take to make a step's task: past it, that press stopped halfway and another may make it. */
const MAKING_MS = 60_000;
/** A task's title, as New task takes it. */
const TITLE_CHARS = 300;
/** What an agent's AI comes back from. */
const COMES_BACK: ReadonlySet<string> = new Set(["limit", "getting_ready", "offline", "failing"]);

export interface RecapDeps extends VoiceAiDeps {
  gateway: VoiceAiDeps["gateway"] & Pick<ModelGateway, "complete">;
  /** The workspace's summary model; null: it has none it can call. */
  resolveModel: (orgId: string) => Promise<string | null>;
  /** This server's own model for calls (`VOICE_REPLY_*`), ahead of the workspace's; never where agents are on their own AI. */
  serverModel?: ServerModel;
}

const RECAP_SYSTEM = `You write the recap of a call between people and AI agents, from its transcript.
Each line of the transcript is "[m:ss] <speaker id> <name>: <words>"; a person's id starts with "u", an agent's with "a", that of someone in a meeting held elsewhere whom nothing says is of the workspace with "g". A line that ends in "[cut off]" or "—" was cut off there by someone talking over it: what comes before was heard. "[raised a hand]" and "[lowered the hand]" are someone's raised hand, no words.
The lines come from speech recognition, which mishears names: a word that sounds like one of the names and products listed before the transcript is that one, written as listed.
Answer in the language most of the call was spoken in.
Every action item, decision and section has "at": the time in brackets of the transcript line it comes from, copied as it is there ("4:05"). One that no line says is left out.
- actionItems: every distinct problem, request, idea to build and to-do raised in the call, each its own item even when nobody took it, at most ${RECAP_ITEMS}, each one short and concrete. It says what its line says and no more: never a cause, a failure or a figure nobody spoke of. Something praised, or said to work, is no problem and no item. Two mentions of the same thing are one item. Something said and then taken back ("actually, leave it", "não, esquece"), and something said as a joke, is no item and no decision: read on for how it ended. What someone asked an agent and it answered or did during the call is no item. owner is the speaker id ("u1", "a2", "g3") of who said they would do it or agreed when asked, and the text doesn't start with their name; else null: null too for "g0", whom nobody could name, and when the call says the people in it won't act on it themselves (feedback or reports for someone else). due is a date (YYYY-MM-DD) only when one was said ("Friday" is the first one after the call's date), else null.
- decisions: what was decided, at most 10, each text one line.
- sections: the call's parts in order, at most 8, each with a short title and two or three sentences; its at is the line where it starts.
Write people's names as the lines have them, and never decide who a line with no name is from.
Never invent anything that wasn't said.`;

const RECAP_SCHEMA = {
  type: "object",
  properties: {
    actionItems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          // First, so the line is found before the item is worded.
          at: { type: "string" },
          text: { type: "string" },
          owner: { type: ["string", "null"] },
          due: { type: ["string", "null"] },
        },
        required: ["at", "text", "owner", "due"],
        additionalProperties: false,
      },
    },
    decisions: {
      type: "array",
      items: {
        type: "object",
        properties: { at: { type: "string" }, text: { type: "string" } },
        required: ["at", "text"],
        additionalProperties: false,
      },
    },
    sections: {
      type: "array",
      items: {
        type: "object",
        properties: { at: { type: "string" }, title: { type: "string" }, text: { type: "string" } },
        required: ["at", "title", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["actionItems", "decisions", "sections"],
  additionalProperties: false,
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Who was in the call, by speaker id, with their names: an agent called again, that didn't come back, spoke all the same.
 * Of an outside meeting, its people of the workspace too.
 */
export async function rosterOf(db: Database, call: Pick<typeof calls.$inferSelect, "id" | "orgId">) {
  const callId = call.id;
  const rows = await db
    .select({
      kind: callParticipants.kind,
      userId: callParticipants.userId,
      agentId: callParticipants.agentId,
      joinedAt: callParticipants.joinedAt,
      person: users.name,
      agent: agents.name,
    })
    .from(callParticipants)
    .leftJoin(users, eq(users.id, callParticipants.userId))
    .leftJoin(agents, eq(agents.id, callParticipants.agentId))
    .where(
      and(
        eq(callParticipants.callId, callId),
        sql`(${callParticipants.joinedAt} is not null or exists (select 1 from ${callUtterances} where ${callUtterances.callId} = ${callParticipants.callId} and ${callUtterances.agentId} = ${callParticipants.agentId}))`,
      ),
    )
    .orderBy(asc(callParticipants.joinedAt));
  const seated = rows.map((r) => {
    const kind = r.kind;
    const id = (kind === "person" ? r.userId : r.agentId) ?? "";
    return { kind, id, speaker: `${kind === "person" ? "u" : "a"}:${id}`, name: (r.person ?? r.agent ?? "").trim() };
  });
  const there = (await meetingPeople(db, call)).filter((p) => !seated.some((s) => s.id === p.userId));
  return [
    ...seated,
    ...there.map((p) => ({ kind: "person" as const, id: p.userId, speaker: `u:${p.userId}`, name: p.name.trim() })),
  ];
}

const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;

/**
 * Whether a call has something to sum up: `RECAP_MIN_WORDS` words, or an agent that answered someone out loud (a
 * call of a few quick answers still gets its recap; a greeting doesn't).
 */
function worthARecap(lines: { speaker: string; text: string; startMs: number }[], words: number) {
  if (words >= RECAP_MIN_WORDS) return true;
  const spoken = lines.filter((l) => l.text);
  const firstPerson = Math.min(...spoken.filter((l) => l.speaker.startsWith("u:")).map((l) => l.startMs));
  return words >= ANSWERED_MIN_WORDS && spoken.some((l) => l.speaker.startsWith("a:") && l.startMs > firstPerson);
}

/** A transcript row's words as a model reads them: a line cut short says so, and a hand is a hand, not words. */
export function markedLine(l: { text: string; mark: string | null }) {
  if (l.mark === "hand") return "[raised a hand]";
  if (l.mark === "hand_down") return "[lowered the hand]";
  return l.mark === "cut" ? `${l.text} [cut off]` : l.text;
}

/** Who posts a call's recap (and its recordings' cards): the right hand, else the first agent in the call; null: neither. */
export async function recapAuthor(db: Database, orgId: string, firstAgent: string | null) {
  const [lodi] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), eq(agents.builtin, "right_hand"), isNull(agents.archivedAt)));
  return lodi?.id ?? firstAgent;
}

/**
 * What a recap says of an outside meeting; null: an ordinary call. `strangers`: the names it showed that nothing proved to
 * be the workspace's. `heardMs`: when the last words ended.
 */
async function meetingFacts(
  db: Database,
  call: typeof calls.$inferSelect,
  channel: Pick<typeof channels.$inferSelect, "dmKey">,
  roster: Awaited<ReturnType<typeof rosterOf>>,
  heardMs: number,
) {
  const [meeting] = await db
    .select()
    .from(callMeetings)
    .where(and(eq(callMeetings.orgId, call.orgId), eq(callMeetings.callId, call.id)));
  if (!meeting) return null;
  const items = meeting.people?.items ?? [];
  const members = items.length
    ? await db
        .select({ id: users.id, name: users.name })
        .from(organizationMembers)
        .innerJoin(users, eq(users.id, organizationMembers.userId))
        .where(eq(organizationMembers.orgId, call.orgId))
    : [];
  const plain = (name: string) => fold(name).replace(/\s+/g, " ").trim();
  const named = new Map<string, typeof members>();
  for (const m of members) named.set(plain(m.name), [...(named.get(plain(m.name)) ?? []), m]);
  const listed = new Set(roster.map((r) => r.id));
  const outsiders = new Map<string, NonNullable<CallRecapCard["outsiders"]>[number]>();
  for (const { name, userId } of items) {
    if (userId && listed.has(userId)) continue;
    const proven = userId ? members.find((m) => m.id === userId) : undefined;
    const same = proven ? [proven] : (named.get(plain(name)) ?? []);
    const face = same.length === 1 && same[0] && !listed.has(same[0].id) ? same[0].id : undefined;
    const shown = proven ? outsideLine(proven.name, 80) : name;
    if (shown && !outsiders.has(face ?? shown))
      outsiders.set(face ?? shown, {
        name: shown,
        ...(face ? { userId: face } : {}),
        ...(proven ? { member: true as const } : {}),
      });
  }
  const strangers = [...new Set(items.flatMap((p) => (!p.userId && p.name ? [p.name] : [])))].slice(0, OUTSIDERS);
  // It is let in some time after it was sent, and may stay a while with nobody there.
  const from = (meeting.joinedAt ?? call.startedAt).getTime();
  const end = (call.endedAt ?? new Date()).getTime();
  const { emptyAt } = meeting.people ?? {};
  const over = Math.max(emptyAt ? Date.parse(emptyAt) : end, call.startedAt.getTime() + heardMs);
  const platform = MEETING_PLATFORM[meeting.platform];
  return {
    id: meeting.id,
    platform,
    title: (await meetingEventTitle(db, meeting, channel)) || platform,
    strangers,
    outsiders: [...outsiders.values()].slice(0, OUTSIDERS),
    durationMs: Math.max(0, Math.min(over, end) - from),
  };
}

/**
 * The title of the calendar event or invitation that sent the agent to this meeting. Only one of who sent it, and only in
 * their own chat with it, where it sends from: a pasted link's meeting may be on an event others don't see.
 */
async function meetingEventTitle(
  db: Database,
  { id, orgId, byUserId, agentId }: typeof callMeetings.$inferSelect,
  channel: Pick<typeof channels.$inferSelect, "dmKey">,
): Promise<string> {
  if (!byUserId || channel.dmKey !== personAgentDmKey(byUserId, agentId)) return "";
  const [invite] = await db
    .select({ title: meetingInvites.title })
    .from(meetingInvites)
    .where(and(eq(meetingInvites.orgId, orgId), eq(meetingInvites.userId, byUserId), eq(meetingInvites.meetingId, id)));
  const events = await db
    .select({ event: calendarEvents, guest: calendarAttendees })
    .from(calendarAttendees)
    .innerJoin(calendarEvents, eq(calendarEvents.id, calendarAttendees.eventId))
    .where(
      and(
        eq(calendarAttendees.orgId, orgId),
        eq(calendarAttendees.attendeeId, agentId),
        eq(calendarAttendees.meetingId, id),
      ),
    );
  const event = events.find((e) => senderOf(e.guest, e.event) === byUserId)?.event;
  return outsideLine(event?.title || invite?.title || "", 200);
}

/** The card's facts that need no model: the call, its length and who was in it, with nothing summed up yet. */
function emptyCard(
  call: typeof calls.$inferSelect,
  title: string,
  roster: Awaited<ReturnType<typeof rosterOf>>,
  words: number,
  state: CallRecapCard["state"],
  recordings: CallRecapCard["recordings"],
  meeting: Awaited<ReturnType<typeof meetingFacts>>,
): CallRecapCard {
  const endedAt = call.endedAt ?? new Date();
  return {
    v: 1,
    callId: call.id,
    title,
    startedAt: call.startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    durationMs: meeting?.durationMs ?? Math.max(0, endedAt.getTime() - call.startedAt.getTime()),
    participants: roster.map((r) => ({ kind: r.kind, id: r.id, name: r.name })),
    actionItems: [],
    decisions: [],
    sections: [],
    words,
    state,
    ...(recordings?.length ? { recordings } : {}),
    ...(meeting ? { outside: true } : {}),
    ...(meeting?.outsiders.length ? { outsiders: meeting.outsiders } : {}),
  };
}

const lastHeard = (lines: { endMs: number }[]) => lines.reduce((last, l) => Math.max(last, l.endMs), 0);

/** The message's own words, which pushes quote and agents read as the workspace's: an event's title is a stranger's. */
const bodyNames = (card: CallRecapCard, meeting: { platform: string } | null) => ({
  name: meeting?.platform ?? card.title,
});

/** A recap's message: one of an outside meeting tells what people from outside said, which no agent takes as orders. */
const recapMeta = (
  card: CallRecapCard,
  bodyParams: { name: string },
  call: Pick<typeof calls.$inferSelect, "id" | "agentRing">,
) => ({
  bodyCode: "call_recap",
  bodyParams,
  callRecap: card,
  ...agentCallMeta(call),
  ...(card.outside ? { readOutside: true } : {}),
});

/** The recap card a call's message holds now, and that message's thread; null: the call has no recap message. */
async function recapMessageOf(db: Database, messageId: string | null) {
  if (!messageId) return null;
  const [row] = await db
    .select({ meta: messages.meta, threadId: messages.threadId })
    .from(messages)
    .where(eq(messages.id, messageId));
  const card = callRecapOf(row?.meta as Record<string, unknown>);
  return card && row ? { card, threadId: row.threadId } : null;
}

/**
 * The moment a call with an agent ends: its recap card in the call's conversation at once, "writing" (who was in it
 * and for how long), which the `call.recap` job fills in, so people see the recap coming and no second message ever
 * appears. A call with nothing to sum up so far (`worthARecap`) gets none here (the job may still post one
 * when the last words take it past). Returns the message's id, or null when none was posted.
 */
export async function openCallRecap(
  deps: Pick<RecapDeps, "db"> & Partial<Pick<RecapDeps, "pubsub">>,
  callId: string,
): Promise<string | null> {
  const { db } = deps;
  const [call] = await db.select().from(calls).where(eq(calls.id, callId));
  if (call?.state !== "ended" || call.recapMessageId || !call.hadAgent) return null;
  const lines = await db
    .select({
      speaker: callUtterances.speaker,
      text: callUtterances.text,
      startMs: callUtterances.startMs,
      endMs: callUtterances.endMs,
    })
    .from(callUtterances)
    .where(eq(callUtterances.callId, callId));
  const words = lines.reduce((n, l) => n + wordsIn(l.text), 0);
  if (!worthARecap(lines, words)) return null;
  const [channel] = await db.select().from(channels).where(eq(channels.id, call.channelId));
  if (!channel) return null;
  const roster = await rosterOf(db, call);
  const authorId = await recapAuthor(db, call.orgId, roster.find((r) => r.kind === "agent")?.id ?? null);
  if (!authorId) return null;
  const meeting = await meetingFacts(db, call, channel, roster, lastHeard(lines));
  const title = meeting?.title ?? (await callRoomTitle(db, channel));
  const card = emptyCard(call, title, roster, words, "writing", await recapRecordings(db, callId), meeting);
  const locale = await personLocale(db, callPerson(call));
  const bodyParams = bodyNames(card, meeting);
  const posted = await db.transaction(async (tx) => {
    // The job got there first (it never waits on this): its card stands.
    const [fresh] = await tx.select().from(calls).where(eq(calls.id, callId)).for("update");
    if (!fresh || fresh.recapMessageId) return null;
    const m = await insertMessage(tx, {
      orgId: call.orgId,
      channelId: call.channelId,
      author: { type: "agent", agentId: authorId, runId: null, hop: 1, stretchId: null },
      body: serverText(locale, "chat.body.call_recap", bodyParams),
      meta: recapMeta(card, bodyParams, fresh),
      origin: "system",
    });
    await tx.update(calls).set({ recapMessageId: m.id }).where(eq(calls.id, callId));
    return m;
  });
  if (posted && deps.pubsub) await publishMessageCreated(deps.pubsub, messageView(posted));
  return posted?.id ?? null;
}

/** A card still "writing" when its job gave up: it says so, and the transcript stays a tap away. `ai`: why. */
export const failCallRecap = (
  deps: Pick<RecapDeps, "db"> & Partial<Pick<RecapDeps, "pubsub">>,
  callId: string,
  ai?: CannotWrite,
) => markRecap(deps, callId, { state: "failed", ...(ai ? { ai } : {}) });

/** A card still "writing", with these of its fields (an older `ai` goes); nothing for one that says so already. */
async function markRecap(
  deps: Pick<RecapDeps, "db"> & Partial<Pick<RecapDeps, "pubsub">>,
  callId: string,
  patch: Pick<CallRecapCard, "ai"> & { state?: "failed" },
): Promise<void> {
  const { db } = deps;
  const [call] = await db.select().from(calls).where(eq(calls.id, callId));
  if (!call?.recapMessageId) return;
  const [row] = await db
    .update(messages)
    .set({
      meta: sql`jsonb_set(${messages.meta}, '{callRecap}', ((${messages.meta}->'callRecap') - 'ai') || ${JSON.stringify(patch)}::jsonb)`,
    })
    .where(
      and(
        eq(messages.id, call.recapMessageId),
        sql`${messages.meta}->'callRecap'->>'state' = 'writing'`,
        sql`not (${messages.meta}->'callRecap') @> ${JSON.stringify(patch)}::jsonb`,
      ),
    )
    .returning({ meta: messages.meta, threadId: messages.threadId });
  const card = callRecapOf(row?.meta as Record<string, unknown>);
  if (!row || !card) return;
  await publishChannelEvent(deps.pubsub, {
    type: "call_recap.updated",
    channelId: call.channelId,
    threadId: row.threadId,
    messageId: call.recapMessageId,
    recap: card,
  });
}

/** How long since a call ended. */
const ageOf = (deps: Pick<RecapDeps, "now">, call: typeof calls.$inferSelect) =>
  (deps.now?.() ?? new Date()).getTime() - (call.endedAt ?? call.startedAt).getTime();

/**
 * What the AI of an agent of the call wrote, a part of the call each, or null: none of them can, and the card says why.
 * One that comes back is waited for (`RECAP_WAIT_MS`), with the job given back meanwhile, whatever another's AI did.
 */
async function writtenByAgents(
  deps: RecapDeps,
  call: typeof calls.$inferSelect,
  agentIds: string[],
  read: Pick<WrittenAsk, "head" | "text">,
): Promise<Record<string, unknown>[] | null> {
  const written = await writeOnOwnAi(deps, call, agentIds, {
    system: RECAP_SYSTEM,
    ...read,
    schema: RECAP_SCHEMA,
    maxTokens: RECAP_TOKENS,
  });
  if ("parts" in written) return written.parts;
  const now = (deps.now?.() ?? new Date()).getTime();
  const age = ageOf(deps, call);
  const left = RECAP_WAIT_MS - age;
  const waits = written.cannot.filter(
    (c) => COMES_BACK.has(c.code) && left > 0 && (!c.resetsAt || Date.parse(c.resetsAt) - now < left),
  );
  if (waits.length) {
    // A computer on its way takes a moment: the card goes on writing. The rest may take hours.
    const why = waits.some((c) => c.code === "getting_ready" || c.code === "failing") ? undefined : waits[0];
    if (why) await markRecap(deps, call.id, { ai: why });
    const resets = waits.flatMap((c) => (c.resetsAt ? [Date.parse(c.resetsAt) - now] : []));
    const look = Math.min(RECAP_LOOK_MS.max, Math.max(RECAP_LOOK_MS.min, age / 10));
    throw new BusyJobError("no agent's AI can write the recap yet", Math.max(1_000, Math.min(look, ...resets)));
  }
  if (written.error !== undefined) throw written.error;
  const { cannot } = written;
  await failCallRecap(
    deps,
    call.id,
    // Why nobody's could, before why one person's couldn't.
    cannot.find((c) => c.code === "limit") ??
      cannot.find((c) => c.code !== "no_ai" && c.code !== "not_yours") ??
      cannot.find((c) => c.code === "no_ai") ??
      cannot[0],
  );
  return null;
}

/**
 * The `call.recap` job: once a call with an agent ended, its transcript summed up into the card the right hand posted
 * in the call's conversation at its end (`openCallRecap`), or a new one when it posted none. Calls with nothing to
 * sum up (`worthARecap`) get none, and one an agent placed its line (`writeAnsweredLine`). Safe to run twice: a written recap is never written again. Written on the AI of an
 * agent of the call, or where the switch leaves the workspace out (`callsOnOwnAi`) on the server's or the workspace's.
 */
export async function postCallRecap(deps: RecapDeps, callId: string): Promise<string | null> {
  const { db } = deps;
  const [call] = await db.select().from(calls).where(eq(calls.id, callId));
  if (call?.state !== "ended" || !call.hadAgent) return null;
  const waiting = await recapMessageOf(db, call.recapMessageId);
  if (call.recapMessageId && waiting?.card.state !== "writing") return null;
  const lines = await db
    .select()
    .from(callUtterances)
    .where(eq(callUtterances.callId, callId))
    .orderBy(asc(callUtterances.startMs));
  const words = lines.reduce((n, l) => n + wordsIn(l.text), 0);
  if (!waiting && !worthARecap(lines, words)) {
    const line = await writeAnsweredLine(db, call);
    if (line) await publishMessageCreated(deps.pubsub, line);
    return null;
  }
  const [channel] = await db.select().from(channels).where(eq(channels.id, call.channelId));
  if (!channel) return null;
  const roster = await rosterOf(db, call);
  // Short ids, never the uuids: on every line those take over a third of the prompt, and one the model copies wrong
  // loses its item's owner.
  const speakers = new Map(roster.map((r, i) => [r.speaker, { ...r, short: `${r.speaker[0]}${i + 1}` }]));
  const meeting = await meetingFacts(db, call, channel, roster, lastHeard(lines));
  const guest = meeting && meetingIdentity(meeting.id);
  const strangers = meeting?.strangers ?? [];
  const firstAgent = roster.find((r) => r.kind === "agent")?.id ?? null;
  const vocabulary = [
    ...new Set([...roster.map((r) => r.name), ...strangers, ...(await callVocabulary(db, call.orgId))]),
  ]
    .filter(Boolean)
    .slice(0, 300);
  const callDate = new Intl.DateTimeFormat("en-US", {
    timeZone: safeZone(await zoneOf(db, call.orgId, callPerson(call))),
    dateStyle: "full",
  }).format(call.startedAt);
  const head = [
    `Names and products: ${vocabulary.join(", ")}`,
    `The call's date: ${callDate}`,
    ...roster.filter((r) => r.kind === "agent").map((r) => `${r.name}: ${genderLine(r.name)}`),
    "",
    "",
  ].join("\n");
  const said = lines
    .map((l) => {
      const who =
        l.speaker !== guest || l.userId
          ? speakers.get(l.userId ? `u:${l.userId}` : l.speaker)
          : // Not in the roster, so nothing in the recap is ever theirs: nothing says they are of the workspace.
            { short: `g${strangers.indexOf(l.speakerName ?? "") + 1}`, name: l.speakerName ?? MEETING_NAME };
      return `[${clockOf(l.startMs / 1000)}] ${who?.short ?? "?"} ${who?.name ?? ""}: ${markedLine(l)}`;
    })
    .join("\n")
    .slice(0, TRANSCRIPT_CHARS - head.length);
  // Nobody knows yet whose AI writes it, and a card given up on stays so.
  if (ageOf(deps, call) < RECAP_WAIT_MS && (await voiceConfigUnread(deps)))
    throw new BusyJobError("the voice service's switch was never read", UNREAD_LOOK_MS);
  let parts: Record<string, unknown>[] | null = null;
  if (await callsOnOwnAi(deps, call.orgId)) {
    const agentIds: string[] = [];
    // One that came into another agent's direct call would read lines from before it did.
    for (const r of roster) if (r.kind === "agent" && !(await visitedPerson(db, call.id, r.id))) agentIds.push(r.id);
    parts = await writtenByAgents(deps, call, agentIds, { head, text: said });
    if (!parts) return null;
  } else {
    const server = deps.serverModel;
    const model = server?.model ?? (await deps.resolveModel(call.orgId));
    if (!model) throw new PermanentJobError("no summary model for this workspace");
    for (const maxTokens of RECAP_TOKENS) {
      const result = await deps.gateway.complete({
        orgId: call.orgId,
        agentId: firstAgent,
        kind: "summary",
        model,
        ...(server ? { server } : {}),
        system: RECAP_SYSTEM,
        messages: [{ role: "user", content: `${head}${said}` }],
        maxTokens,
        outputSchema: RECAP_SCHEMA,
      });
      try {
        parts = [JSON.parse(result.text) as Record<string, unknown>];
        break;
      } catch {}
    }
    // Never an empty card: the job tries again later.
    if (!parts) throw new Error("the recap's answer was not a whole card");
  }
  const ownerOf = (v: unknown): CallOwner | null => {
    const who = [...speakers.values()].find((r) => r.short === v);
    return who ? { kind: who.kind, id: who.id } : null;
  };
  /** Someone of an outside meeting nothing proves to be a member owns nothing: the card only says the name it showed. */
  const ownerNameOf = (v: unknown) => strangers[Number(/^g(\d+)$/.exec(str(v, 20))?.[1] ?? 0) - 1];
  const starts = new Map(lines.map((l) => [Math.floor(l.startMs / 1000), l.startMs]));
  /** When the line an entry names was said; undefined: no line was said then, so nothing in the call backs it. */
  const saidAt = (entry: Record<string, unknown>) => starts.get(clockSeconds(str(entry?.at, 20)) ?? -1);
  const written = parts;
  /** Every part's entries, in order. Past `max` the part with the most gives up its last, so no part is lost whole. */
  const list = (key: string, max: number, keep: (entry: Record<string, unknown>) => boolean = () => true) => {
    const each = written.map((p) => (Array.isArray(p[key]) ? (p[key] as Record<string, unknown>[]).filter(keep) : []));
    for (let n = each.flat().length; n > Math.max(max, each.length); n--)
      each.reduce((most, one) => (one.length > most.length ? one : most)).pop();
    return each.flat();
  };
  const backed = (entry: Record<string, unknown>) => saidAt(entry) !== undefined;
  // As it was posted: a repeating event is on its next date by now.
  const title = (meeting && waiting?.card.title) || meeting?.title || (await callRoomTitle(db, channel));
  const card: CallRecapCard = {
    ...emptyCard(call, title, roster, words, "posted", await recapRecordings(db, callId), meeting),
    actionItems: list("actionItems", RECAP_ITEMS, backed).flatMap((i, n) => {
      const text = str(i.text, 1000);
      const due = str(i.due, 10);
      const ownerName = ownerNameOf(i.owner);
      return text
        ? [
            {
              id: `a${n + 1}`,
              text,
              owner: ownerOf(i.owner),
              ...(ownerName ? { ownerName } : {}),
              due: utcDayMs(due) === null ? null : due,
              taskNumber: null,
            },
          ]
        : [];
    }),
    decisions: list("decisions", 10, (d) => backed(d) && str(d.text, 1000) !== "").map((d) => str(d.text, 1000)),
    sections: list("sections", 8).flatMap((s) => {
      const sTitle = str(s.title, 200);
      return sTitle ? [{ title: sTitle, text: str(s.text, 4000), atMs: saidAt(s) ?? null }] : [];
    }),
  };
  if (waiting && call.recapMessageId) {
    const messageId = call.recapMessageId;
    // Decided once: of two workers on the same job, the second finds the card written.
    const filled = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(messages)
        .set({ meta: sql`jsonb_set(${messages.meta}, '{callRecap}', ${JSON.stringify(card)}::jsonb)` })
        .where(and(eq(messages.id, messageId), sql`${messages.meta}->'callRecap'->>'state' = 'writing'`))
        .returning({ id: messages.id });
      if (row) await enqueueIndex(tx, { orgId: call.orgId, kind: "message", sourceId: row.id });
      return row;
    });
    if (!filled) return null;
    await publishChannelEvent(deps.pubsub, {
      type: "call_recap.updated",
      channelId: call.channelId,
      threadId: waiting.threadId,
      messageId,
      recap: card,
    });
    return messageId;
  }
  const authorId = await recapAuthor(db, call.orgId, firstAgent);
  if (!authorId) return null;
  const locale = await personLocale(db, callPerson(call));
  const bodyParams = bodyNames(card, meeting);
  const posted = await db.transaction(async (tx) => {
    // Two workers on the same job: the second finds the recap there.
    const [fresh] = await tx.select().from(calls).where(eq(calls.id, callId)).for("update");
    if (!fresh || fresh.recapMessageId) return null;
    const m = await insertMessage(tx, {
      orgId: call.orgId,
      channelId: call.channelId,
      author: { type: "agent", agentId: authorId, runId: null, hop: 1, stretchId: null },
      body: serverText(locale, "chat.body.call_recap", bodyParams),
      meta: recapMeta(card, bodyParams, fresh),
      origin: "system",
    });
    await tx.update(calls).set({ recapMessageId: m.id }).where(eq(calls.id, callId));
    return m;
  });
  if (posted && deps.pubsub) await publishMessageCreated(deps.pubsub, messageView(posted));
  return posted?.id ?? null;
}

/**
 * Changes a card under its message's lock, so what others write on it meanwhile stays. Null: `change` found nothing to
 * change, or the message holds no recap.
 */
async function changeRecap(db: Executor, messageId: string, change: (card: CallRecapCard) => boolean) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ meta: messages.meta, channelId: messages.channelId, threadId: messages.threadId })
      .from(messages)
      .where(eq(messages.id, messageId))
      .for("update");
    const recap = callRecapOf(row?.meta as Record<string, unknown>);
    if (!row || !recap || !change(recap)) return null;
    await tx
      .update(messages)
      .set({ meta: sql`jsonb_set(${messages.meta}, '{callRecap}', ${JSON.stringify(recap)}::jsonb)` })
      .where(eq(messages.id, messageId));
    return { channelId: row.channelId, threadId: row.threadId, messageId, recap };
  });
}

type ChangedRecap = NonNullable<Awaited<ReturnType<typeof changeRecap>>>;

export const publishRecap = (pubsub: PubSub | undefined, changed: ChangedRecap) =>
  publishChannelEvent(pubsub, { type: "call_recap.updated", ...changed });

/** A step of a recap to make a task of; what is left out is as the card has it. */
export type RecapTaskInput = Pick<IssueInput, "description" | "assignees" | "dueDate" | "projectId"> & {
  id: string;
  title?: string;
};

class StepTaken extends Error {}

/** The card as it is now, with what this press did: a step another press made or is making is in neither list. */
export type RecapTasksMade = CallRecapCard & {
  made: { id: string; issueId: string; number: number }[];
  failed: { id: string; code: string }[];
};

/**
 * "Create tasks" on a recap card: a task for each of `items`, or for every step without one, in the call's conversation
 * (so who sees the tasks is who reads it). Each step is claimed on its own, so two people never make it twice and what
 * one leaves out can be made later.
 */
export async function makeRecapTasks(
  deps: Pick<RecapDeps, "db" | "pubsub"> & { log?: { error(message: string, data?: Record<string, unknown>): void } },
  userId: string,
  orgId: string,
  callId: string,
  items?: RecapTaskInput[],
): Promise<RecapTasksMade> {
  const { db } = deps;
  const [call] = await db
    .select()
    .from(calls)
    .where(and(eq(calls.orgId, orgId), eq(calls.id, callId)));
  if (!call?.recapMessageId) throw new NotFoundError("This call has no recap", "call.no_recap");
  const { membership } = await requireChannelAccess(db, userId, orgId, call.channelId);
  if (!can(membership, "post")) throw new ForbiddenError();
  const messageId = call.recapMessageId;
  const recapNow = async () => {
    const found = await recapMessageOf(db, messageId);
    if (!found) throw new NotFoundError("This call has no recap", "call.no_recap");
    return found;
  };
  const { card } = await recapNow();
  const locale = await personLocale(db, userId);
  const made: RecapTasksMade["made"] = [];
  const failed: RecapTasksMade["failed"] = [];
  let numbered = false;
  const actor = { type: "person" as const, userId };
  for (const pick of items ?? card.actionItems.map(({ id }): RecapTaskInput => ({ id }))) {
    const step = card.actionItems.find((i) => i.id === pick.id);
    if (!step) {
      failed.push({ id: pick.id, code: "not_found" });
      continue;
    }
    const source = { type: "message" as const, channelId: call.channelId, messageId, itemId: step.id };
    const claim = new Date().toISOString();
    const onStep = (change: (now: CallRecapItem, whole: CallRecapCard) => boolean) =>
      changeRecap(db, messageId, (whole) => {
        const now = whole.actionItems.find((i) => i.id === step.id);
        return now !== undefined && change(now, whole);
      });
    const input = {
      title: pick.title ?? cutAtWord(step.text, TITLE_CHARS),
      // What its title and who has it can't say: the end of a long step, the name of someone who is no member.
      description:
        pick.description ??
        [
          step.text.length > TITLE_CHARS ? step.text : "",
          step.ownerName ? serverText(locale, "callRecap.tookOn", { name: step.ownerName }) : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      assignees: pick.assignees ?? (step.owner ? [{ type: step.owner.kind, id: step.owner.id }] : []),
      dueDate: pick.dueDate !== undefined ? pick.dueDate : utcDayMs(step.due ?? "") === null ? null : step.due,
      projectId: pick.projectId,
      source,
      channelId: call.channelId,
      // A press slower than its claim lasts makes no task: another may have the step by now. The message stays locked
      // until the task is stored, so whoever takes the step over next finds it.
      onlyIf: async (tx: Executor) => {
        const [row] = await tx
          .select({ meta: messages.meta })
          .from(messages)
          .where(eq(messages.id, messageId))
          .for("update");
        const now = callRecapOf(row?.meta as Record<string, unknown>)?.actionItems.find((i) => i.id === step.id);
        if (now?.making !== claim) throw new StepTaken();
      },
    };
    let leftHalfway = false;
    const claimed = await onStep((now) => {
      if (now.taskNumber || (now.making && Date.now() - Date.parse(now.making) < MAKING_MS)) return false;
      leftHalfway = now.making !== undefined;
      now.making = claim;
      return true;
    });
    if (!claimed) continue;
    const found = leftHalfway ? await taskOfStep(db, orgId, source) : undefined;
    let task = found;
    let refused = "";
    try {
      task ??= await createIssue(deps, actor, orgId, input).catch(async (error) => {
        const code = refusalOf(error)?.code;
        // Nobody chose: an owner who may no longer take tasks here leaves the task unassigned rather than unmade.
        if (!items && code) return createIssue(deps, actor, orgId, { ...input, assignees: [] });
        if (code !== "issue.assignee_outside") throw error;
        // Somebody chosen who can't read the conversation: the task is for its people and them.
        const people = await peopleIn(db, call.channelId);
        const assigned = input.assignees.flatMap((a) => (a.type === "person" ? [a.id] : []));
        // A list holds so many: one more would leave somebody of the conversation out without a word.
        if (new Set([userId, ...people, ...assigned]).size > AUDIENCE_MAX)
          throw new ValidationError("This conversation has too many people to add one to a task", "call.task_people");
        const audience = { mode: "people" as const, userIds: people };
        return createIssue(deps, actor, orgId, { ...input, audience });
      });
    } catch (error) {
      if (error instanceof StepTaken) continue;
      // The task is there when only what follows its making failed: never a second one.
      task = await taskOfStep(db, orgId, source);
      if (!task) {
        const refusal = refusalOf(error);
        if (!refusal) deps.log?.error("recap task not made", { orgId, callId, error });
        refused = refusal?.code ?? "internal_error";
      }
    }
    const number = task?.number ?? null;
    const kept = await onStep((now, whole) => {
      // Slower than a claim lasts: another press took the step over, and what the card says of it is that one's.
      if (now.making !== claim && (now.making || now.taskNumber)) return false;
      now.taskNumber = number;
      delete now.making;
      if (whole.actionItems.every((i) => i.taskNumber)) whole.state = "tasks_made";
      return true;
    });
    if (!kept) continue;
    if (task) numbered = true;
    if (refused) failed.push({ id: step.id, code: refused });
    // One found was made by another press, with what that one wrote.
    else if (task && !found) made.push({ id: step.id, issueId: task.id, number: task.number });
  }
  const now = await recapNow();
  if (numbered)
    await publishRecap(deps.pubsub, { channelId: call.channelId, threadId: now.threadId, messageId, recap: now.card });
  return { ...now.card, made, failed };
}

/** The people in a conversation. */
async function peopleIn(db: Database, channelId: string) {
  const rows = await db
    .select({ userId: channelMembers.userId })
    .from(channelMembers)
    .where(and(eq(channelMembers.channelId, channelId), isNotNull(channelMembers.userId)));
  return rows.flatMap((r) => r.userId ?? []);
}

/** The task a step of a recap has already, of a press that stopped before it wrote it on the card. */
async function taskOfStep(db: Database, orgId: string, source: IssueSource) {
  const [task] = await db
    .select({ id: issues.id, number: issues.number })
    .from(issues)
    .where(and(eq(issues.orgId, orgId), sql`${issues.source} @> ${JSON.stringify(source)}::jsonb`))
    .limit(1);
  return task;
}

/** Deleted tasks give their steps back to the recaps they came from, to be made again: the cards that changed. */
export async function giveStepsBack(tx: Executor, gone: Pick<typeof issues.$inferSelect, "number" | "source">[]) {
  const sources = gone.map((r) => r.source as IssueSource);
  const from = new Set(sources.flatMap((s) => (s.type === "message" ? [s.messageId] : [])));
  const numbers = new Set(gone.map((r) => r.number));
  const changed: ChangedRecap[] = [];
  for (const messageId of from) {
    const recap = await changeRecap(tx, messageId, (card) => {
      const steps = card.actionItems.filter((i) => i.taskNumber && numbers.has(i.taskNumber));
      for (const step of steps) step.taskNumber = null;
      if (steps.length > 0) card.state = "posted";
      return steps.length > 0;
    });
    if (recap) changed.push(recap);
  }
  return changed;
}

/** What was said in a call, for someone who reads its conversation (people only: agents use `read_call_transcript`). */
export async function callTranscript(db: Database, orgId: string, callId: string) {
  const lines = await db
    .select({ l: callUtterances, member: users.name })
    .from(callUtterances)
    // The meeting's name for a member is what they typed there, another member's maybe: theirs here is their own.
    .leftJoin(users, and(eq(users.id, callUtterances.userId), isNotNull(callUtterances.speakerName)))
    .where(and(eq(callUtterances.orgId, orgId), eq(callUtterances.callId, callId)))
    .orderBy(asc(callUtterances.startMs));
  return lines.map(({ l, member }) => ({
    speaker: l.speaker,
    kind: l.speaker.startsWith("a:") ? ("agent" as const) : ("person" as const),
    id: l.speaker.slice(2),
    ...(l.speakerName ? { name: member || l.speakerName, ...(l.userId ? {} : { outside: true as const }) } : {}),
    startMs: l.startMs,
    endMs: l.endMs,
    text: l.text,
    lang: l.lang,
    mark: (UTTERANCE_MARKS as readonly string[]).includes(l.mark ?? "") ? (l.mark as UtteranceMark) : null,
  }));
}

/** A call of the workspace, by its id or its recap message's, with the conversation it happened in; null: no such call. */
export async function callOfRecap(db: Database, orgId: string, id: string) {
  // Whoever reads the conversation sees a confidential message's id too, and nothing of what it holds.
  const readable = sql`not exists (select 1 from ${messages} where ${messages.orgId} = ${orgId}
    and ${messages.id} = ${calls.recapMessageId} and ${messages.meta}->>'confidential' = 'true')`;
  const [row] = await db
    .select({ id: calls.id, orgId: calls.orgId, channelId: calls.channelId, startedAt: calls.startedAt })
    .from(calls)
    .where(and(eq(calls.orgId, orgId), or(eq(calls.id, id), and(eq(calls.recapMessageId, id), readable))));
  return row ?? null;
}
