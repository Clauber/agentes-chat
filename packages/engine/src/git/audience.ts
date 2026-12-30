import type { Database } from "@agenteschat/db";
import { isLimited, openTo } from "../connectors/audience";
import { activeConnections } from "../connectors/connections";
import { teamGitHub } from "../connectors/own-github";
import { type GitHostId, teamGitConnections } from "./hosts";

/**
 * Who the workspace's git hosts are for (ADR 0350), where a person reads or does something through one outside a run:
 * a skill or notes from a link, a coding task's pull request, the list of repositories, a webhook, a routine on pull
 * requests. The GitHub App's tokens answer to the same list: where it is installed the workspace has its connection
 * (`syncGitHubAppConnection`). In a run the Tool Gateway asks (`closedToRun`), and for the agent's computer the git
 * proxy (`closedToWorkingRuns`).
 */

/** Whether the workspace's GitHub is for this person; with none connected there is nothing to close. */
export async function githubOpenTo(db: Database, orgId: string, userId: string | null) {
  const connection = teamGitHub(await activeConnections(db, orgId));
  return !connection || openTo(db, connection, userId);
}

/** The git hosts of the workspace that aren't for this person. */
export async function gitHostsClosedTo(
  db: Database,
  orgId: string,
  userId: string | null,
): Promise<ReadonlySet<GitHostId>> {
  const limited = teamGitConnections(await activeConnections(db, orgId)).filter((c) => isLimited(c.connection));
  const open = await Promise.all(limited.map((c) => openTo(db, c.connection, userId)));
  return new Set(limited.filter((_, i) => !open[i]).map((c) => c.host.id));
}

/** Whether the team's GitHub is one for some people only: then nothing of it is left on an agent's computer. */
export async function githubLimited(db: Database, orgId: string) {
  const connection = teamGitHub(await activeConnections(db, orgId));
  return connection !== undefined && isLimited(connection);
}
