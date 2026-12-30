import { and, type Executor, eq, schema } from "@agenteschat/db";
import { caches } from "./cache";
import { type RoutineBrief, routineBriefOf } from "./routine-brief";
import type { AgentRun } from "./runs";

const { messages } = schema;

export interface RoutineOfRun {
  routineId: string;
  /** The `routine_runs` row of this firing (null on triggers written before it was carried). */
  routineRunId: string | null;
  name: string;
}

/** The routine behind a run, from its trigger (`meta.routine`); null for anything else. */
export async function routineOfRun(
  db: Executor,
  run: Pick<AgentRun, "orgId" | "triggerMessageId">,
): Promise<RoutineOfRun | null> {
  const [m] = await db
    .select({ meta: messages.meta })
    .from(messages)
    .where(and(eq(messages.orgId, run.orgId), eq(messages.id, run.triggerMessageId)));
  const r = m?.meta.routine as { id?: unknown; name?: unknown; runId?: unknown } | undefined;
  if (!r || typeof r.id !== "string") return null;
  return {
    routineId: r.id,
    routineRunId: typeof r.runId === "string" ? r.runId : null,
    name: typeof r.name === "string" ? r.name : "",
  };
}

/** The routine's brief a message carries, read once (`caches.routineBriefs`); null for any other message. */
export async function briefOfMessage(db: Executor, orgId: string, messageId: string): Promise<RoutineBrief | null> {
  return caches.routineBriefs.getOrLoad(
    `${orgId}:${messageId}`,
    async () => {
      const [m] = await db
        .select({ meta: messages.meta })
        .from(messages)
        .where(and(eq(messages.orgId, orgId), eq(messages.id, messageId)));
      return routineBriefOf(m?.meta);
    },
    (brief) => brief !== null,
  );
}

/** The brief of a routine's background run (ADR 0053 §4), from its trigger; null for any other run. */
export const routineBriefOfRun = (db: Executor, run: Pick<AgentRun, "orgId" | "triggerMessageId">) =>
  briefOfMessage(db, run.orgId, run.triggerMessageId);
