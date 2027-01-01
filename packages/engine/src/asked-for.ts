import { and, eq, inArray, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import { runChain } from "./authority";
import { answeredProposal, typedFor } from "./context/asked";
import { mayCoverMore, PERIOD_SUMMARY_READS_DAYS } from "./context/summary-sources";
import { messageIdOf } from "./message-links";
import type { QuoteRef } from "./messages";
import { fold } from "./names-in";
import { inTheApp, withOwnReach } from "./own-reach";
import { isRightHandId } from "./right-hand";
import { lodiReach, rightHandReach } from "./right-hand-reach";
import { authorityOfCall } from "./runs";
import { type SearchDeps, searchForUser } from "./search";
import { adminChannelSql, channelReaderSql, fileSeenSql, taskSeenSql } from "./task-access";
import type { ToolContext, ToolDefinition } from "./tools/types";
import { wikiPageVisibleSql } from "./wiki-links";

const { artifacts, calls, channels, contextItems, issues, messages, wikiPages } = schema;

/*
 * What an administrator asks their right hand for by name (ADR 0151, addendum of 2026-12-31). An agent reads for them
 * what they take part in (`own-reach.ts`); a private channel they aren't in, or a page, task or file limited to others,
 * opens for one reading call when two things name it: the call itself, and what they typed. A search, a list or a brief
 * names none, so it never brings one up.
 */

type Kind = "channel" | "page" | "task" | "file";

/** The reading tools' inputs that name one thing (or, `query`, find it by its title). No other call opens anything. */
const NAMES: Record<string, Record<string, Kind>> = {
  search_context: { channel: "channel" },
  read_conversation: { channel: "channel", message: "channel", thread_id: "channel" },
  get_summary: { thread_id: "channel" },
  expand: { item_id: "channel" },
  read_call_transcript: { call_id: "channel" },
  read_wiki_page: { page: "page" },
  list_issues: { issue: "task", query: "task" },
  read_artifact: { artifact_id: "file" },
  list_artifacts: { query: "file" },
};

/** At most this many titles hold the words a call gave, the closest in length first. */
const TITLES = 20;

const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** The id in what a call names something by: the id itself, or the first in its link after the workspace's own. */
export const idIn = (ref: string, orgId: string): string | null =>
  ref.match(UUIDS)?.find((id) => id.toLowerCase() !== orgId) ?? null;

const uuidArray = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

/** Closed to this person's agents, open to them in the app: what being an administrator adds. */
const closedSql = (rule: () => SQL) => sql`(not ${withOwnReach(rule, [])} and ${inTheApp(rule)})`;

interface Closed {
  id: string;
  names: string[];
  number?: number;
  /** The channel it lives in: whoever names it asks for what is in it. */
  channelId?: string | null;
  channelName?: string | null;
}

/** The channels where these ids live: a channel's own, a message's, a call's or its recap's, a memory's. */
const channelsOf = (orgId: string, ids: string[]) => sql`(
  select unnest(${uuidArray(ids)})
  union all select m.channel_id from ${messages} m where m.org_id = ${orgId}::uuid and m.id = any(${uuidArray(ids)})
  union all select k.channel_id from ${calls} k
    where k.org_id = ${orgId}::uuid and (k.id = any(${uuidArray(ids)}) or k.recap_message_id = any(${uuidArray(ids)}))
  union all select unnest(i.channel_ids) from ${contextItems} i
    where i.org_id = ${orgId}::uuid and i.id = any(${uuidArray(ids)}))`;

/** What `ref` names of `kind` that is closed to this person's agents and that they may open in the app. */
async function closedNamed(ctx: ToolContext, person: string, kind: Kind, ref: string, title: boolean) {
  const user = sql`${person}::text`;
  const id = messageIdOf(ref, ctx.orgId) ?? idIn(ref, ctx.orgId);
  const like = `%${ref.trim().replace(/[\\%_]/g, "\\$&")}%`;
  const live = sql`c.org_id = ${ctx.orgId}::uuid and c.kind = 'channel' and c.archived_at is null`;
  const read = async (query: SQL) =>
    rowsOf<{ id: string; name: string; slug?: string; number?: number; channel_id?: string; channel_name?: string }>(
      await ctx.db.execute(query),
    ).map(
      (r): Closed => ({
        id: r.id,
        names: [r.name, ...(r.slug ? [r.slug] : []), ...(kind === "file" ? [r.name.replace(/\.\w{1,8}$/, "")] : [])],
        ...(r.number ? { number: Number(r.number) } : {}),
        channelId: r.channel_id,
        channelName: r.channel_name,
      }),
    );
  if (kind === "channel") {
    const which = id
      ? sql`c.id in ${channelsOf(ctx.orgId, [id])}`
      : sql`lower(c.name) = lower(${ref.trim().replace(/^#/, "").trim()})`;
    return read(sql`select c.id, c.name from ${channels} c
      where ${live} and ${which} and ${closedSql(() => channelReaderSql(sql`c.id`, user))}`);
  }
  if (kind === "page")
    return read(sql`select ${wikiPages.id} as id, ${wikiPages.title} as name, ${wikiPages.slug} as slug from ${wikiPages}
      where ${wikiPages.orgId} = ${ctx.orgId}::uuid and ${wikiPages.deletedAt} is null
        and ${id ? sql`${wikiPages.id} = ${id}::uuid` : sql`(${wikiPages.slug} = ${ref.trim()} or ${wikiPages.title} ilike ${like})`}
        and ${closedSql(() => wikiPageVisibleSql(user))}
      order by length(${wikiPages.title}) limit ${TITLES}`);
  if (kind === "task") {
    const number = /^#?(\d{1,9})$/.exec(ref.trim())?.[1];
    const which = title
      ? sql`t.title ilike ${like}`
      : number
        ? sql`t.number = ${Number(number)}`
        : id
          ? sql`t.id = ${id}::uuid`
          : sql`false`;
    return read(sql`select t.id, t.title as name, t.number, c.id as channel_id, c.name as channel_name
      from ${issues} t left join ${channels} c on c.id = t.channel_id and c.kind = 'channel'
      where t.org_id = ${ctx.orgId}::uuid and ${which} and ${closedSql(() => taskSeenSql("t", user))}
      order by length(t.title) limit ${TITLES}`);
  }
  const which = title ? sql`${artifacts.title} ilike ${like}` : id ? sql`${artifacts.id} = ${id}::uuid` : sql`false`;
  return read(sql`select ${artifacts.id} as id, ${artifacts.title} as name, c.id as channel_id, c.name as channel_name
    from ${artifacts} left join ${channels} c on c.id = ${artifacts.channelId} and c.kind = 'channel'
    where ${artifacts.orgId} = ${ctx.orgId}::uuid and ${artifacts.deletedAt} is null and ${which}
      and ${closedSql(() => fileSeenSql(user))}
    order by length(${artifacts.title}) limit ${TITLES}`);
}

/** Scripts written without spaces: a name there is found inside the text, since nothing says where a word ends. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;

/** Whether `text` says `name`, whole, in any case and accent, whatever joins its words ("sales-q3", "Sales Q3"). */
function says(text: string, name: string): boolean {
  const words = fold(name).match(/[\p{L}\p{N}]+/gu);
  if (!words) return false;
  const whole = words.join("[^\\p{L}\\p{N}]+");
  return new RegExp(
    UNSPACED.test(name) ? whole : `(?<![\\p{L}\\p{N}_-])${whole}(?![\\p{L}\\p{N}_]|-[\\p{L}\\p{N}])`,
    "u",
  ).test(fold(text));
}

/** Whether `text` gives a task's number: "#24", its link, or 24 standing alone, not part of a date, hour or amount. */
const saysNumber = (text: string, n: number) =>
  new RegExp(
    `(?:#|issues/|(?<![\\p{L}\\p{N}\\p{Sc}.,:/-]))${n}(?![\\p{L}\\p{N}\\p{Sc}%]|[.,:/-]\\p{N}|\\s*[%\\p{Sc}])`,
    "u",
  ).test(text);

/**
 * What the person behind this call typed for it, only in their own conversation alone with their right hand.
 * Null for another agent, a routine, a request made aloud, one passed on, and where somebody else reads or hears the
 * answer.
 */
async function askedAlone(ctx: ToolContext) {
  if (!ctx.runId || ctx.everyMember) return null;
  const authority = await authorityOfCall(ctx);
  const person = authority.kind === "person" ? authority.personId : null;
  if (!person) return null;
  const [reach, heard] = await Promise.all([rightHandReach(ctx.db, ctx), lodiReach(ctx)]);
  if (!reach?.full || reach.personId !== person || !heard?.alone || heard.personId !== person) return null;
  const said = await typedFor(ctx, person);
  return said && `${said.typed}\n${said.before}`;
}

/** What the right hand's previous answer in this conversation opened: a question that goes on from it needs no name. */
async function openedBefore(ctx: ToolContext): Promise<string[]> {
  const root = (await runChain(ctx.db, ctx.orgId, ctx.runId))?.rootMessageId;
  const runId = root ? (await answeredProposal({ ...ctx, triggerMessageId: root })).runId : null;
  return runId ? openedByRuns(ctx.db, ctx.orgId, [runId]).then((runs) => [...runs.values()].flat()) : [];
}

/**
 * What each of these runs opened by name (`openedFor`), as its steps keep it; a run that opened nothing isn't there.
 * Only our own reading tools' steps count: a connected server fills its own `data`.
 */
export async function openedByRuns(db: ToolContext["db"], orgId: string, runIds: string[]) {
  if (runIds.length === 0) return new Map<string, string[]>();
  const rows = rowsOf<{ run_id: string; ids: string[] }>(
    await db.execute(sql`select s.run_id, jsonb_agg(distinct o.id) as ids
      from agent_run_steps s cross join lateral jsonb_array_elements_text(
        case when jsonb_typeof(s.data->'data'->'opened') = 'array' then s.data->'data'->'opened' end) o(id)
      where s.org_id = ${orgId}::uuid and s.run_id = any(${uuidArray(runIds)}) and s.kind = 'tool_result'
        and s.data->>'name' = any(${`{${Object.keys(NAMES).join(",")}}`}::text[])
        and coalesce(s.data->>'external', '') <> 'true'
      group by s.run_id`),
  );
  return new Map(rows.map((r) => [r.run_id, r.ids]));
}

/**
 * Of these messages and memories, the ones that tell what the right hand opened by name: the answers of the runs that
 * did, and what was made from one (a summary, a correction that quotes it). A summary that may cover more than it names
 * (`mayCoverMore`) counts with every answer of the time it covers. A message that quotes a passage of one counts too: it
 * holds the passage in its own text. They stay in the person's own conversation with it, where they asked; anything that
 * would carry them out of there leaves them out.
 */
export async function tellOpened(
  ctx: Pick<ToolContext, "db" | "orgId" | "agentId">,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0 || !(await isRightHandId(ctx.db, ctx.orgId, ctx.agentId))) return new Set();
  const items = await ctx.db
    .select({ id: contextItems.id, kind: contextItems.kind, sourceIds: contextItems.sourceIds })
    .from(contextItems)
    .where(and(eq(contextItems.orgId, ctx.orgId), inArray(contextItems.id, ids)));
  const more = items.filter(mayCoverMore).map((i) => i.id);
  // No other agent opens anything by name (`openedFor`): the steps of their runs, most of a busy channel's, go unread.
  const own = sql`case when m.author_agent_id = ${ctx.agentId}::uuid then m.agent_run_id end`;
  const says = sql`${own} as run_id, m.meta->'quotes' as quotes`;
  const mayTell = sql`(${own} is not null or m.meta->'quotes' is not null)`;
  const read = rowsOf<{ id: string; run_id: string | null; quotes: QuoteRef[] | null }>(
    await ctx.db.execute(sql`select m.id, ${says} from ${messages} m
      where m.org_id = ${ctx.orgId}::uuid and m.id = any(${uuidArray(ids)}) and ${mayTell}
      union select i.id, ${says} from ${contextItems} i
        join ${messages} m on m.org_id = i.org_id and m.id = any(i.source_ids) and ${mayTell}
        where i.org_id = ${ctx.orgId}::uuid and i.id = any(${uuidArray(ids)})
      union select i.id, ${says} from ${contextItems} i
        join ${messages} m on m.org_id = i.org_id and m.channel_id = any(i.channel_ids) and ${mayTell}
          and m.created_at <= i.covers_until
          and m.created_at >= case when i.kind = 'thread_summary' then '-infinity'::timestamptz
            else i.created_at - make_interval(days => ${PERIOD_SUMMARY_READS_DAYS}) end
          and (i.kind <> 'thread_summary' or coalesce(m.thread_id, m.id)::text = i.scope_id)
        where i.org_id = ${ctx.orgId}::uuid and i.id = any(${uuidArray(more)})`),
  );
  const quotedIn = (quotes: QuoteRef[] | null) =>
    (Array.isArray(quotes) ? quotes : []).flatMap((q) => (q.source.kind === "message" ? [q.source.messageId] : []));
  const [opened, quoted] = await Promise.all([
    openedByRuns(ctx.db, ctx.orgId, [...new Set(read.flatMap((r) => r.run_id ?? []))]),
    // A message quotes only ones written before it, so this ends.
    tellOpened(ctx, [...new Set(read.flatMap((r) => quotedIn(r.quotes)))]),
  ]);
  return new Set(
    read
      .filter((r) => (r.run_id && opened.has(r.run_id)) || quotedIn(r.quotes).some((id) => quoted.has(id)))
      .map((r) => r.id),
  );
}

/** `tellOpened` for what a call reads on purpose: none of them where the person asks in that same conversation. */
export async function tellOpenedElsewhere(ctx: ToolContext, ids: string[]): Promise<Set<string>> {
  const told = await tellOpened(ctx, ids);
  return told.size > 0 && (await askedAlone(ctx)) ? new Set() : told;
}

/**
 * The ids this call opens past what its person takes part in (`withOwnReach`): what its input names, closed to their
 * agents, that they may open in the app now and asked for themselves. None for nearly every call, which costs one read.
 */
export async function openedFor(
  tool: Pick<ToolDefinition, "name" | "connectionId">,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<string[]> {
  const fields = tool.connectionId || !Object.hasOwn(NAMES, tool.name) ? undefined : NAMES[tool.name];
  const refs = Object.entries(fields ?? {}).flatMap(([field, kind]) => {
    const ref = input[field];
    return typeof ref === "string" && ref.trim() ? [{ kind, ref, title: field === "query" }] : [];
  });
  if (refs.length === 0 || !ctx.runId || !(await isRightHandId(ctx.db, ctx.orgId, ctx.agentId))) return [];
  const { personId } = await authorityOfCall(ctx);
  if (!personId) return [];
  const closed = (await Promise.all(refs.map((r) => closedNamed(ctx, personId, r.kind, r.ref, r.title)))).flat();
  if (closed.length === 0) return [];
  const words = await askedAlone(ctx);
  if (!words) return [];
  // An id or a link of theirs names the thing, or the channel it lives in.
  const typedIds = [...new Set(words.toLowerCase().match(UUIDS) ?? [])].slice(0, TITLES);
  const places = typedIds.length
    ? rowsOf<{ id: string }>(
        await ctx.db.execute(sql`select c.id from ${channels} c where c.org_id = ${ctx.orgId}::uuid
          and c.id in ${channelsOf(ctx.orgId, typedIds)}`),
      ).map((r) => r.id)
    : [];
  const known = new Set([...typedIds, ...places, ...(await openedBefore(ctx))]);
  return closed
    .filter(
      (c) =>
        known.has(c.id) ||
        (c.channelId && known.has(c.channelId)) ||
        c.names.some((name) => says(words, name)) ||
        (c.channelName && says(words, c.channelName)) ||
        (c.number !== undefined && saysNumber(words, c.number)),
    )
    .map((c) => c.id);
}

/**
 * The line an ordinary search of the right hand ends with when the same words are in private channels its administrator
 * may open and isn't in: that there is something, and in which, nothing of what it says. Null for anybody else, and for
 * a channel the conversation was told of in the last day.
 */
export async function closedChannelsNote(deps: SearchDeps, ctx: ToolContext, query: string): Promise<string | null> {
  if (!(await isRightHandId(ctx.db, ctx.orgId, ctx.agentId))) return null;
  const person = ctx.runId ? (await authorityOfCall(ctx)).personId : null;
  if (!person) return null;
  const user = sql`${person}::text`;
  const closed = rowsOf<{ id: string; name: string }>(
    await ctx.db.execute(sql`select ${channels.id} as id, ${channels.name} as name from ${channels}
      where ${channels.orgId} = ${ctx.orgId}::uuid and ${channels.archivedAt} is null and ${channels.deletedAt} is null
        and ${channels.dmKey} is null and ${inTheApp(() => adminChannelSql(sql`${ctx.orgId}::uuid`, user))}
        and not ${withOwnReach(() => channelReaderSql(sql`${channels.id}`, user), [])}
        and ${channels.visibility} = 'private'
        and not exists (select 1 from ${messages} told where told.org_id = ${ctx.orgId}::uuid
          and told.channel_id = ${ctx.channelId}::uuid and told.author_agent_id = ${ctx.agentId}::uuid
          and told.created_at > now() - interval '1 day'
          and lower(told.body) ~ ('#' || regexp_replace(lower(${channels.name}), '([^[:alnum:]])', '\\\\\\1', 'g') || '(?![[:alnum:]_-])'))`),
  );
  if (closed.length === 0 || !(await askedAlone(ctx))) return null;
  const ids = closed.map((c) => c.id);
  const hits = await inTheApp(() =>
    searchForUser(deps, person, ctx.orgId, { text: query, channelIds: ids, reach: ids, wordsOnly: true }),
  );
  const names = closed.filter((c) => hits.some((h) => h.channelIds.includes(c.id))).map((c) => `#${c.name}`);
  if (names.length === 0) return null;
  return `(Something on this is also in ${names.join(", ")}, private and without them: you haven't read it. Say that in one short line, naming it, and that they can ask you to look there. Look only once they do.)`;
}
