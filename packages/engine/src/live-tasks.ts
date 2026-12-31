import { and, inArray, isNull, schema, sql } from "@agenteschat/db";

const { machineTasks } = schema;

type TaskRow = typeof machineTasks.$inferSelect;

/**
 * A live task: it runs or may (queued, in our queue or being started;
 * running; interrupted and may come back) and hasn't ended. The one
 * predicate for "a task of the mission is live" (ADR 0044): rows
 * (`isLiveTaskRow`), Drizzle queries (`liveTaskWhere`) and raw SQL over an
 * alias (`liveTaskSqlAs`). Imports no other engine module: `follow-through.ts`
 * reads it, and `machine-tasks.ts` would close a cycle.
 */
export const LIVE_TASK_STATUSES: readonly TaskRow["status"][] = ["queued", "running", "interrupted"];
const ACTIVE = LIVE_TASK_STATUSES as TaskRow["status"][];
export const isLiveTaskRow = (t: Pick<TaskRow, "status" | "endedAt"> | null | undefined) =>
  Boolean(t && LIVE_TASK_STATUSES.includes(t.status) && !t.endedAt);
export const liveTaskWhere = () => and(isNull(machineTasks.endedAt), inArray(machineTasks.status, ACTIVE));
export const liveTaskSqlAs = (alias: string) =>
  sql.raw(`${alias}.ended_at is null and ${alias}.status in (${ACTIVE.map((s) => `'${s}'`).join(", ")})`);
