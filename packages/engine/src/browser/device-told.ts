import type { PlanStep } from "@agenteschat/adapters/browser-device";
import { readScript, saidTo, saidToAll } from "@agenteschat/adapters/browser-script";
import { and, desc, eq, inArray, schema, sql } from "@agenteschat/db";
import type { ToolContext } from "../tools/types";
import { runsOf, sharedRequest } from "./device-parts";
import { PERSONAL_BROWSER } from "./types";

/**
 * What agents of one request tell each other by name (ADR 0341 §7), as in `say Bia: the G4 at step 25 covers mine`, or
 * all at once, as in `say Team: the cut is in`. A colleague hears it with the answer to its next call. One about to end has no next call: it hears it as it ends. And
 * whoever speaks to one that ended already is told so, since nobody else will do what it asks.
 */
const { agentRuns, agentRunSteps: steps, agents, messages } = schema;

type Run = Pick<ToolContext, "db" | "orgId" | "runId">;

const saidIn = (all: PlanStep[]) =>
  all.flatMap(({ action, text }) => (action === "say" && typeof text === "string" ? [text] : []));

const ofBrowser = sql`${steps.data} ->> 'name' = ${PERSONAL_BROWSER}`;

/** What colleagues told this agent that no answer of its calls has, each once. "": nothing. */
export async function toldMeanwhile(run: Run): Promise<string> {
  const { db, orgId, runId } = run;
  const request = await sharedRequest(run);
  if (!request) return "";
  const own = and(eq(steps.orgId, orgId), eq(steps.runId, runId), ofBrowser);
  const [last] = await db
    .select({ id: steps.id, name: agents.name })
    .from(steps)
    .innerJoin(agentRuns, and(eq(agentRuns.orgId, orgId), eq(agentRuns.id, steps.runId)))
    .innerJoin(agents, and(eq(agents.orgId, orgId), eq(agents.id, agentRuns.agentId)))
    .where(and(own, eq(steps.kind, "tool_call")))
    .orderBy(desc(steps.seq))
    .limit(1);
  // One that did nothing on the page has nothing there to put right.
  if (!last) return "";
  const script = sql<string>`${steps.data} -> 'input' ->> 'do'`;
  const theirs = await db
    .select({ name: agents.name, script })
    .from(steps)
    .innerJoin(agentRuns, and(eq(agentRuns.orgId, orgId), eq(agentRuns.id, steps.runId)))
    .innerJoin(agents, and(eq(agents.orgId, orgId), eq(agents.id, agentRuns.agentId)))
    .innerJoin(messages, and(eq(messages.orgId, orgId), eq(messages.id, agentRuns.triggerMessageId)))
    .where(
      and(
        eq(steps.orgId, orgId),
        eq(steps.kind, "tool_call"),
        ofBrowser,
        sql`${script} like '%say %'`,
        inArray(
          agentRuns.agentId,
          request.team.map(({ id }) => id),
        ),
        request.same,
      ),
    )
    .orderBy(steps.id);
  const told = theirs.flatMap(({ name, script }) =>
    saidIn(readScript(script).steps).flatMap((words) =>
      saidTo(last.name, words) || saidToAll(words) ? [{ name, words }] : [],
    ),
  );
  if (!told.length) return "";
  const heard = await db
    .select({ text: sql<string>`concat(${steps.data} ->> 'content', ${steps.data} ->> 'told')` })
    .from(steps)
    .where(own);
  const news = told.filter(({ words }) => !heard.some(({ text }) => text.includes(words)));
  if (!news.length) return "";
  const said = news.map(({ name, words }) => `- ${name}: “${words}”`).join("\n");
  // Kept on its last call, so it isn't told twice.
  await db
    .update(steps)
    .set({ data: sql`${steps.data} || jsonb_build_object('told', concat(${steps.data} ->> 'told', ${said}::text))` })
    .where(and(eq(steps.orgId, orgId), eq(steps.id, last.id)));
  return said;
}

/** The colleagues these steps tell something whose work on this request is over. */
export async function pastHearing(run: Run, all: PlanStep[]): Promise<string[]> {
  const said = saidIn(all);
  const request = said.length ? await sharedRequest(run) : undefined;
  const told = request?.team.filter(({ name }) => said.some((words) => saidTo(name, words))) ?? [];
  if (!request || !told.length) return [];
  const runs = await runsOf(run, request);
  const over = ({ id }: { id: string }) => ["done", "failed", "canceled"].includes(runs.get(id)?.status ?? "done");
  return told.filter(over).map(({ name }) => name);
}
