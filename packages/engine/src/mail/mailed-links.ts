import { urlsIn } from "@agenteschat/adapters";
import { and, eq, schema } from "@agenteschat/db";
import { UUID } from "../authority";
import type { ToolContext, ToolOutput } from "../tools/types";

const { agentRuns } = schema;
/** Between a mail server's clock and ours. */
const CLOCKS_APART_MS = 60_000;

/**
 * What a mailbox tool adds to its result's data for the outbound check (`addResult`), of the links in the emails it
 * shows. `sentLinks`: in one that arrived before this run began, so nothing the agent read or wrote in the run is in
 * them. `newLinks`: in one that came later, which a service may have written with the agent's own words. `sentTo`: the
 * addresses the mailbox reads. `at`: when the email arrived by the server's clock or ours, never its sender's word; null
 * when that isn't known, which counts as newer. `text`: as the agent is shown it.
 */
export async function mailedLinks(
  ctx: Pick<ToolContext, "db" | "orgId" | "runId">,
  sentTo: string[],
  emails: { at: Date | null; text: string }[],
): Promise<ToolOutput["data"]> {
  // One with nothing after a `?` is never refused for what it repeats.
  const linked = emails
    .map(({ at, text }) => ({ at, links: urlsIn(text).filter((u) => u.includes("?")) }))
    .filter(({ links }) => links.length > 0);
  if (linked.length === 0) return undefined;
  const [run] = UUID.test(ctx.runId)
    ? await ctx.db
        .select({ createdAt: agentRuns.createdAt })
        .from(agentRuns)
        .where(and(eq(agentRuns.orgId, ctx.orgId), eq(agentRuns.id, ctx.runId)))
    : [];
  const began = run ? run.createdAt.getTime() - CLOCKS_APART_MS : 0;
  const before = (at: Date | null) => at !== null && at.getTime() < began;
  const links = (some: typeof linked) => [...new Set(some.flatMap((email) => email.links))];
  return {
    sentLinks: links(linked.filter(({ at }) => before(at))),
    newLinks: links(linked.filter(({ at }) => !before(at))),
    sentTo,
  };
}
