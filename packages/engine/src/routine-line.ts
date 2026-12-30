import { type Executor, type SQL, schema, sql } from "@agenteschat/db";
import { WOKEN_AT } from "./outbox";

const { agentRuns, outbox, routineRuns, routines } = schema;

/**
 * The line of one agent's scheduled routines (`queueBehindAgentRoutine`): one works, the others look again every
 * `AGENT_QUEUE_POLL_MS`. Here the oldest of them is woken as the agent becomes free. Its imports stay this few: `runs.ts`
 * uses it, and the firing rules import `runs.ts`.
 */

/**
 * The open look of a routine run (`rr`) that waits, or waited, in the line, by its key's start: a range of
 * `outbox_open_dedupe2_idx`, read once for the run (`offset 0`, as in `routineJobAlive`) and never by a join.
 */
const lookOf = (state: SQL) => sql`(select l.id from ${outbox} l where l.status in (${state})
  and l.dedupe_key ~>=~ ('routine.run:' || rr.id::text || ':after:')
  and l.dedupe_key ~<~ ('routine.run:' || rr.id::text || ':after;') limit 1 offset 0)`;

/**
 * A job (`o`) due now, in the place of a routine run (`rr`) in a full line: as due as that run was when its slot was
 * taken (or its own time came, for one queued ahead of it), before everything that became due while it waited.
 */
const inPlace = (now: Date) => sql`next_attempt_at = greatest(rr.at, rr.created_at),
  payload = o.payload || jsonb_build_object(${WOKEN_AT}::text, ${now.toISOString()}::text)`;

/**
 * The agent has no routine's run at work: the oldest one waiting for that looks now, not at its next look. Only that
 * one: the others wait for its end. Nothing while another run of the agent's routines still works or is being started.
 * A look under way in this same instant is missed, and finds the agent free at its next one.
 */
export async function wakeNextRoutine(db: Executor, orgId: string, agentId: string, now = new Date()) {
  await db.execute(sql`
    with rr as materialized (
      select w.id, w.at, w.created_at from ${routineRuns} w
      join ${routines} r on r.id = w.routine_id and r.agent_id = ${agentId}::uuid
      where w.org_id = ${orgId}::uuid and w.status = 'queued' and w.finished_at is null
        and w.event ->> 'waitingFor' is not null
        and not exists (select 1 from ${routineRuns} b
          join ${routines} br on br.id = b.routine_id and br.agent_id = ${agentId}::uuid
          left join ${agentRuns} a on a.id = b.agent_run_id
          where b.org_id = ${orgId}::uuid and b.finished_at is null
            and (b.status = 'starting' or (b.status = 'started' and a.status in ('queued', 'running'))))
      order by w.at, w.created_at, w.id
      limit 1
    )
    update ${outbox} o set ${inPlace(now)}
    from rr
    where o.id = ${lookOf(sql`'pending'`)} and o.status = 'pending'
      and o.next_attempt_at > ${now.toISOString()}::timestamptz`);
}

/**
 * The run a routine that waited in the line just started keeps the routine's place: its job would otherwise stand
 * behind everything that became due while the routine waited. One that never waited is as due as its run.
 */
export async function keepLinePlace(db: Executor, routineRunId: string, agentRunId: string, now = new Date()) {
  await db.execute(sql`update ${outbox} o set ${inPlace(now)}
    from ${routineRuns} rr
    where rr.id = ${routineRunId}::uuid and o.dedupe_key = ${`agent_run.execute:${agentRunId}`} and o.status = 'pending'
      and ${lookOf(sql`'pending', 'processing'`)} is not null`);
}
