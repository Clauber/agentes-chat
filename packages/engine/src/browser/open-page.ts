import { and, eq, schema, sql } from "@agenteschat/db";
import type { ToolGateway } from "../tools/gateway";
import type { ToolContext } from "../tools/types";
import { playLine } from "./device-band";
import { cleanPages } from "./page-ref";
import { PERSONAL_BROWSER } from "./types";

/** A page that answers later than this is left for the agent to read: the run never waits long for it. */
const OPEN_PAGE_MS = 2_500;
/** What each thing done on it first may take. */
const LINE_MS = 300;
const OPENING = "page-";
const openingOf = (runId: string) => `${OPENING}${runId}`;
/** Whether a run opened with this call: the server's, and not one the agent made. */
export const isOpening = (runId: string, toolUseId: string | null | undefined) =>
  !!toolUseId?.startsWith(openingOf(runId));
const steps = schema.agentRunSteps;
const { data, runId } = steps;
/** The same of a step of any run, in SQL. */
export const isOpeningSql = sql<boolean>`starts_with(coalesce(${data} ->> 'toolUseId', ''), concat(${OPENING}::text, ${runId}))`;

/** Whether the run did it already, for a worker that went before its first turn. */
async function wasBegun({ db, orgId, runId: run }: ToolContext, toolUseId: string) {
  const [step] = await db
    .select({ id: steps.id })
    .from(steps)
    .where(
      and(
        eq(steps.orgId, orgId),
        eq(runId, run),
        eq(steps.kind, "tool_call"),
        sql`${data} ->> 'toolUseId' = ${toolUseId}`,
      ),
    )
    .limit(1);
  return !!step;
}

/** Said of the page by what was done there for the agent of what the request itself spells out. */
const DONE =
  "What the request itself spells out is done there for you, with what is said to be still being done: never do it again. ";
const IN_PART = (came: string) =>
  `What the request itself spells out was begun there for you, and this came of it:\n${came}\nDo what is missing of it, and never again what is done. `;
const BEGUN =
  "What the request itself spells out was begun there for you, and nobody knows how far it got: do only what the page shows is missing of it. ";

/**
 * The page a request was sent from beside, as it is now (ADR 0341 §7): the agent's first turn is then what to do on it
 * and not a call to read it. A call of the agent's own tool through the Tool Gateway, so every check, the run's steps
 * and the mark of outside content are those of any read. What the request itself says of the page is done first
 * (`meta.first`, by `openingFor`), once, if the agent `acts`: it can think now, and asks nobody before whatever it
 * does. Empty when there is no such page, or it didn't answer.
 */
export async function openPageNow(
  tools: Pick<ToolGateway, "invoke">,
  ctx: ToolContext,
  meta: Record<string, unknown> | null | undefined,
  acts: () => Promise<boolean>,
): Promise<string> {
  const [on, another] = cleanPages(meta?.pages);
  if (!on?.tab || another) return "";
  const { tab } = on;
  const run = async (toolUseId: string, lines: string[]) => {
    const late = AbortSignal.timeout(OPEN_PAGE_MS + lines.length * LINE_MS);
    const signal = ctx.signal ? AbortSignal.any([ctx.signal, late]) : late;
    const input = { do: [`tab ${tab}`, ...lines].join("\n") };
    const answer = await tools.invoke({ ...ctx, signal }, { toolUseId, name: PERSONAL_BROWSER, input });
    return answer.type === "result" ? answer.output : undefined;
  };
  const opening = openingOf(ctx.runId);
  const lines = Array.isArray(meta?.first) ? meta.first.filter((line) => typeof line === "string") : [];
  const first = lines.length > 0 && (await acts());
  const begun = first && (await wasBegun(ctx, opening));
  // What changes the page ends with how it is then, and may be answered with its last clicks still being done.
  const done = first && !begun ? await run(opening, lines) : undefined;
  const whole = !!done && !done.isError;
  const seen = whole ? done : await run(first ? `${opening}-read` : opening, ["read"]);
  const read = seen && !seen.isError ? seen.content : "";
  const did = whole ? DONE : begun ? BEGUN : done?.data?.partly === true ? IN_PART(done.content) : "";
  if (!read && !did) return "";
  const now = read
    ? `${did ? "This is how it is now" : "Read just now"}: you have it, with its handles. Act on it straight away, never read it again first.\n${read}`
    : "Read it before you go on.";
  return [`# The page beside the request (tab ${tab})\n${did}${now}`, playLine(read, ctx.agentId, meta)]
    .filter(Boolean)
    .join("\n\n");
}
