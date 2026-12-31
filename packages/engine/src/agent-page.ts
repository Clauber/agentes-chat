import { and, type Database, eq, isNull, schema, sql } from "@agenteschat/db";
import { type AgentPageFacts, toolServersOn } from "@agenteschat/i18n/agent-page";
import { listAgentGroups } from "./agent-groups";
import { agentEmails } from "./agent-mail/views";
import { type AiStatusDeps, agentAiStates, shownAiState } from "./ai-status";
import { agentRights, canTalkTo, editorsOf, ownsOrManagesAgent, seesAgentDetails, speakerOf } from "./audience";
import { agentCallsOn, type CallsDeps, callsAvailable } from "./calls/calls";
import { requireDesktopAccess } from "./desktop";
import { ForbiddenError } from "./errors";
import { levelOf, mailGrants, orgMailAccounts } from "./mail/accounts";
import { can, getMembership } from "./organizations";
import { isRightHand } from "./right-hand";
import { rightHandToolServers } from "./right-hand-servers";
import { getAgentComputer } from "./sandbox";
import { isBillingHold, orgStanding } from "./standing";
import { workspaceBudgetPercent } from "./usage";
import { isPersonalWorkspace } from "./workspace-mode";

export interface AgentPageDeps {
  ai?: Pick<AiStatusDeps, "gateway" | "machines">;
  /** Absent on a server with no calls. */
  readonly calls?: Pick<CallsDeps, "db" | "voice" | "now"> | undefined;
  /** People pick the computers agents work on: no provisioner gives the workspace one. */
  picksComputers: boolean;
}

type PageAgent = Parameters<typeof shownAiState>[1] &
  Parameters<typeof agentRights>[0] & { id: string; builtin: string | null; machineId: string | null };

/**
 * What the page of `agent` shows to `person`, from the same rules its screens read (`AGENT_PAGE`): their own view of
 * it, never more. For `product_help`, which says where a setting is only when it is there.
 */
export async function agentPageFacts(
  deps: AgentPageDeps,
  db: Database,
  orgId: string,
  agent: PageAgent,
  person: string,
): Promise<AgentPageFacts> {
  const membership = await getMembership(db, person, orgId);
  const { canManage: manages, canEdit: edits } = agentRights(agent, person, membership);
  const decides = ownsOrManagesAgent(agent, person, membership);
  const details = seesAgentDetails(agent, person, membership);
  const managesAgents = can(membership, "manage_agents");
  const [
    members,
    personal,
    emails,
    ai,
    standing,
    computer,
    ownServers,
    watches,
    groups,
    calls,
    callsPeople,
    usesApi,
    givesMailbox,
  ] = await Promise.all([
    db.$count(schema.organizationMembers, eq(schema.organizationMembers.orgId, orgId)),
    isPersonalWorkspace(db, orgId),
    agentEmails(db, orgId, agent.id),
    deps.ai ? shownAiState({ db, ...deps.ai }, agent, person) : null,
    orgStanding(db, orgId),
    decides ? getAgentComputer(db, person, orgId, agent.id) : null,
    can(membership, "read") ? rightHandToolServers(db, person, orgId) : null,
    requireDesktopAccess(db, person, orgId, agent.id).then(
      () => true,
      (e) => {
        if (e instanceof ForbiddenError) return false;
        throw e;
      },
    ),
    membership ? listAgentGroups(db, person, orgId) : [],
    deps.calls ? callsAvailable(deps.calls, orgId) : false,
    deps.calls ? agentCallsOn(deps.calls, orgId) : false,
    managesAgents ? usesApiKey(deps, db, orgId) : false,
    canTalkTo(agent, person, speakerOf(membership)) ? hasMailboxToGive(db, orgId, agent.id, person) : false,
  ]);
  const { userIds, roleIds } = editorsOf(agent);
  return {
    rightHand: isRightHand(agent),
    details,
    manages,
    decides,
    edits,
    mine: agent.ownerUserId === person,
    solo: personal && members === 1,
    audiencePicked: agent.audienceMode === "people",
    editorsPicked: userIds.length + roleIds.length > 0,
    managesAgents,
    configures: can(membership, "configure"),
    administers: can(membership, "administrator"),
    addsApps: can(membership, "manage_connectors"),
    givesMailbox,
    email: emails.has(agent.id),
    ai: ai?.state !== "no_ai",
    held: isBillingHold(standing),
    picksComputers: deps.picksComputers,
    watches,
    computer: !deps.picksComputers || agent.machineId !== null,
    toolServers: toolServersOn(computer),
    rightHandServers: ownServers !== null,
    calls,
    callsPeople,
    departments: groups.length > 0,
    usesApi,
  };
}

/** Whether `person` connected a mailbox the agent holds nothing of: only they give it (ADR 0038). */
async function hasMailboxToGive(db: Database, orgId: string, agentId: string, person: string) {
  const ids = (await orgMailAccounts(db, orgId)).filter((a) => a.createdByUserId === person).map((a) => a.id);
  const grants = await mailGrants(db, orgId, ids);
  return ids.some((id) => levelOf(grants.get(id)?.get(agentId) ?? new Set()).level === "none");
}

/** `workspaceUsesApi` of the apps: something was paid for through a key this month, or an agent thinks with one. */
async function usesApiKey(deps: AgentPageDeps, db: Database, orgId: string) {
  if ((await workspaceBudgetPercent(db, orgId)) > 0) return true;
  if (!deps.ai) return false;
  const { agents } = schema;
  const onKeys = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), isNull(agents.archivedAt), sql`coalesce(${agents.brain}, 'model') = 'model'`));
  const states = await agentAiStates(
    { db, ...deps.ai },
    orgId,
    onKeys.map((a) => a.id),
  );
  return [...states.values()].some((s) => s.state === "ready");
}
