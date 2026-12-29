import { type Database, rowsOf, type SQL, sql } from "@agenteschat/db";
import { prunedHarnessTried } from "./outside";

const DAY_MS = 86_400_000;

/**
 * An ended run keeps its whole transcript this long: done, failed, canceled, or cut off. A run that has not ended is
 * never touched.
 */
export const RUN_TRANSCRIPT_KEPT_DAYS = 60;

/**
 * What an old ended run is still read for, none of it from the conversation: who is behind it (without `steeredBy`, a
 * consultation hidden from that person would show), what holds its mission from going on, the hash of the prompt a
 * mission's session last had, and what the run history shows. A list of what stays, so a key added to the transcript is
 * dropped by default (ADR 0343).
 */
const KEPT_KEYS = [
  "steeredBy",
  "steeredRelayed",
  "followThroughVerdict",
  "detachedWaits",
  "promptKey",
  "repo",
  "deniedRepo",
  "accountSwitch",
  "accountMove",
];
/** Of the catch-up check, what `catchUpBar` and `overruledHere` read for 30 days; never its brief or its reasons. */
const KEPT_TRIAGE_KEYS = ["outcome", "overruledAt"];

/** The object `from` with only `keys`, those it has. */
const only = (from: SQL, keys: string[]) =>
  sql`(select coalesce(jsonb_object_agg(k, ${from} -> k), '{}'::jsonb) from unnest(${`{${keys.join(",")}}`}::text[]) k where ${from} ? k)`;

/**
 * Cuts the transcript of runs that ended longer ago than the window down to `KEPT_KEYS`. `pruned` marks it: it can't
 * be continued (`continuableEnd`), and the next pass skips it. Active runs are never touched.
 *
 * In small batches, so a backlog never holds locks or PGlite's event loop on one statement. Returns how many it cut.
 */
export async function pruneEndedRunTranscripts(
  db: Database,
  options: { now?: Date; days?: number; batch?: number } = {},
): Promise<number> {
  const now = (options.now ?? new Date()).getTime();
  const before = sql`${new Date(now - (options.days ?? RUN_TRANSCRIPT_KEPT_DAYS) * DAY_MS).toISOString()}::timestamptz`;
  const batch = options.batch ?? 500;

  let cut = 0;
  for (;;) {
    const [res] = rowsOf<{ n: number }>(
      await db.execute(sql`with picked as (
          select id from agent_runs
          -- A case, so the transcript (large, out of line) is only read for a run past its window.
          where case
            when status not in ('done', 'failed', 'canceled') then false
            when coalesce(finished_at, created_at) >= ${before} then false
            when transcript is null or transcript ? 'pruned' then false
            else true
          end
          order by created_at, id
          limit ${batch}
          for update skip locked
        ), gone as (
          update agent_runs r
          set bridge = null, transcript = ${only(sql`r.transcript`, KEPT_KEYS)} || '{"pruned": true}'::jsonb ||
            case when r.transcript ? 'catchUpTriage'
              then jsonb_build_object('catchUpTriage', ${only(sql`(r.transcript -> 'catchUpTriage')`, KEPT_TRIAGE_KEYS)})
              else '{}'::jsonb end || ${prunedHarnessTried(sql`r.transcript`)}
          from picked p
          where r.id = p.id
          returning 1
        )
        select count(*)::int as n from gone`),
    );
    const n = res?.n ?? 0;
    if (n === 0) break;
    cut += n;
  }
  return cut;
}
