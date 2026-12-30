import { and, type Executor, eq, rowsOf, type SQL, schema, sql } from "@agenteschat/db";

const { channelReads, threadFollows, messages } = schema;

/**
 * Who follows a thread (the inbox and the phone app's "Seguir"). A person's
 * explicit choice (`thread_follows`) wins: following adds them, unfollowing
 * mutes them even where they wrote. Without one, they follow the threads
 * they started (not a routine's root) or wrote in.
 *
 * Following means: notified of replies (`thread_reply`), and replies count
 * as unread in the channel list.
 */
export function followsThreadSql(orgId: string | SQL, userId: string | SQL, root: SQL): SQL {
  return sql`coalesce(
    (select tf.following from ${threadFollows} tf
      where tf.org_id = ${orgId}::uuid and tf.root_message_id = ${root} and tf.user_id = ${userId}),
    exists (select 1 from ${messages} fr where fr.org_id = ${orgId}::uuid and fr.id = ${root}
      and fr.author_user_id = ${userId} and fr.meta->'routine' is null)
    or exists (select 1 from ${messages} fp where fp.org_id = ${orgId}::uuid and fp.thread_id = ${root}
      and fp.author_user_id = ${userId} and fp.deleted_at is null)
  )`;
}

/** The person unfollowed it on purpose: it leaves their Threads even where they are mentioned. */
export const mutedThreadSql = (orgId: string | SQL, userId: string | SQL, root: SQL): SQL =>
  sql`exists (select 1 from ${threadFollows} mf
    where mf.org_id = ${orgId}::uuid and mf.root_message_id = ${root} and mf.user_id = ${userId} and not mf.following)`;

/**
 * `thread_follows.updated_at` of a follow the person didn't choose after muting its channel: the server's own
 * (`followThread`), or one from before the mute (`setChannelMuted`). They follow the thread, and the mute still holds.
 */
export const FOLLOW_NOT_CHOSEN = new Date(0);

/**
 * Whether what is said in this place reaches none of the person's devices (ADR 0071, amendment of 2026-12-29): their
 * choice about the thread first (muted, or followed by hand since the channel was muted), else the channel's mute.
 * `root`: the thread's first message, which a message outside threads is for itself.
 */
export function mutedPlaceSql(orgId: string | SQL, userId: string | SQL, channelId: SQL, root: SQL): SQL {
  return sql`coalesce(
    (select case when not tf.following then true when tf.updated_at > ${FOLLOW_NOT_CHOSEN.toISOString()}::timestamptz then false end
      from ${threadFollows} tf
      where tf.org_id = ${orgId}::uuid and tf.root_message_id = ${root} and tf.user_id = ${userId}),
    (select mr.muted from ${channelReads} mr
      where mr.org_id = ${orgId}::uuid and mr.channel_id = ${channelId} and mr.user_id = ${userId}),
    false)`;
}

/** The people among `userIds` who muted this place (`mutedPlaceSql`). */
export async function mutedAmong(
  db: Executor,
  orgId: string,
  place: { channelId: string; rootId?: string | null },
  userIds: readonly string[],
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = rowsOf<{ id: string }>(
    await db.execute(sql`select u.id from unnest(${`{${userIds.join(",")}}`}::text[]) as u(id)
      where ${mutedPlaceSql(orgId, sql`u.id`, sql`${place.channelId}::uuid`, sql`${place.rootId ?? null}::uuid`)}`),
  );
  return new Set(rows.map((r) => r.id));
}

/**
 * These people follow the thread from now on (a card in it waits on them): its replies count as unread for them. A
 * choice already made, following or muted, stays, and a muted channel stays muted (`FOLLOW_NOT_CHOSEN`).
 */
export async function followThread(
  db: Executor,
  orgId: string,
  channelId: string,
  rootId: string,
  userIds: readonly string[],
): Promise<void> {
  if (userIds.length === 0) return;
  await db
    .insert(threadFollows)
    .values(
      [...new Set(userIds)].map((userId) => ({
        orgId,
        channelId,
        rootMessageId: rootId,
        userId,
        following: true,
        updatedAt: FOLLOW_NOT_CHOSEN,
      })),
    )
    .onConflictDoNothing();
}

/** Explicit choices about one thread: who follows it on purpose and who muted it. */
export async function threadFollowChoices(db: Executor, orgId: string, rootId: string) {
  const rows = await db
    .select({ userId: threadFollows.userId, following: threadFollows.following })
    .from(threadFollows)
    .where(and(eq(threadFollows.orgId, orgId), eq(threadFollows.rootMessageId, rootId)));
  return {
    followers: rows.filter((r) => r.following).map((r) => r.userId),
    muted: new Set(rows.filter((r) => !r.following).map((r) => r.userId)),
  };
}

/**
 * When this person last read a thread's replies (`thread_reads`), or closed or archived it themselves while it still
 * is: setting a thread aside deals with what came before, often from the Threads list without opening it. -infinity
 * if neither.
 */
export function threadReadAtSql(orgId: string, userId: string, root: SQL): SQL {
  return sql`greatest(
    (select tr.last_read_at from ${schema.threadReads} tr where tr.root_message_id = ${root} and tr.user_id = ${userId}),
    (select greatest(case when st.closed_by = ${userId} then st.closed_at end,
        case when st.archived_by = ${userId} then st.archived_at end)
      from ${schema.threads} st where st.org_id = ${orgId}::uuid and st.root_message_id = ${root}),
    '-infinity'::timestamptz)`;
}

/**
 * Who hears a new message's `channel.activity` (their unread marks): the people in its channel, and for a thread's
 * reply only those following the thread or mentioned in it (a reply elsewhere never counts for them). `dm`: the
 * lists to read again.
 */
export async function activityAudience(
  db: Executor,
  channelId: string,
  threadId: string | null,
  mentioned: readonly string[] = [],
) {
  const named =
    mentioned.length > 0
      ? sql`cm.user_id in (${sql.join(
          mentioned.map((id) => sql`${id}`),
          sql`, `,
        )}) or `
      : sql``;
  const inThread = threadId
    ? sql`and (${named}${followsThreadSql(sql`cm.org_id`, sql`cm.user_id`, sql`${threadId}::uuid`)})`
    : sql``;
  const rows = rowsOf<{ org_id: string; user_id: string; dm: boolean }>(
    await db.execute(sql`select cm.org_id, cm.user_id, (c.kind = 'dm') as dm from ${schema.channelMembers} cm
      join ${schema.channels} c on c.org_id = cm.org_id and c.id = cm.channel_id
      where cm.channel_id = ${channelId}::uuid and cm.user_id is not null ${inThread}`),
  );
  return { orgId: rows[0]?.org_id ?? null, dm: rows[0]?.dm === true, userIds: new Set(rows.map((r) => r.user_id)) };
}
