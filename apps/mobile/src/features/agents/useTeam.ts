import { type Agent, useAgentGroups, useAgentStatuses, useAgents, useApprovals, useDms } from "@agenteschat/client";
import { seesFactsOnly } from "@agenteschat/client/lib/agent-facts";
import { WORK_TICK_MS } from "@agenteschat/client/lib/agent-work";
import { listsAgent, startsDm } from "@agenteschat/client/lib/audience";
import { inCallWords } from "@agenteschat/client/lib/call-card";
import { mayConnectAi } from "@agenteschat/client/lib/no-ai";
import { useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { useCallPresence } from "../calls/queries";
import { reuseValues, samePlain } from "../chats/rowFacts";
import { useDirectory, useMeId, useNow, useOrgId } from "../shared/hooks";
import { channelNameIn, useChannelNames } from "../status/hooks";
import { lastTalks, type RowOpens, rowOpens, teamStates } from "./team-list";
import { type TeamRowContext, type TeamRowFacts, teamRowFacts } from "./team-row";
import { useTeamReads } from "./useTeamReads";

/**
 * Agentes' reads, once for the whole list: who is on the team, how each one stands for me, what its row says and what a
 * press on it opens. What didn't change stays the same object, so a memoized row draws again for its own news alone.
 */
export function useTeam() {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const meId = useMeId();
  const dir = useDirectory();
  // The directory's own read: a team that didn't load says so and asks again, never "create your first agent".
  const directory = useAgents(orgId);
  const groups = useAgentGroups(orgId);
  const { reads, runs, outages, waitingAgain } = useTeamReads();
  const { waiting, work, presence } = reads;
  const statuses = useAgentStatuses(orgId);
  const dms = useDms(orgId);
  const approvals = useApprovals(orgId);
  const channels = useChannelNames();
  const inCalls = useCallPresence();
  // One clock for every row's "4 min".
  const now = useNow(WORK_TICK_MS);

  // A teammate's private agent seen by its facts alone is on the team too, locked: the server unlists it everywhere else.
  const agents = useMemo(
    () => [...dir.agentById.values()].filter((a) => seesFactsOnly(a) || (a.listed !== false && listsAgent(org, a))),
    [dir.agentById, org],
  );
  const states = useSameValues(useMemo(() => teamStates(agents, reads), [agents, reads]));

  const talked = useMemo(() => lastTalks(dms.data), [dms.data]);
  const dmOf = useMemo(
    () =>
      new Map((dms.data ?? []).flatMap((d) => (d.with.type === "agent" ? [[d.with.id, d.channelId] as const] : []))),
    [dms.data],
  );
  const ctx = useMemo<TeamRowContext>(
    () => ({
      t,
      locale: i18n.language,
      now,
      presence,
      agentName: (id) => dir.agentById.get(id)?.name,
      channelName: (id) => channelNameIn(channels, id),
      inCall: (id) => {
        const where = inCalls.get(`agent:${id}`);
        return where
          ? inCallWords(t, where, where.channelId ? channelNameIn(channels, where.channelId) : undefined)
          : null;
      },
      connects: (agent) => mayConnectAi(agent, meId, org),
      talked,
    }),
    [t, i18n.language, now, presence, dir.agentById, channels, inCalls, meId, org, talked],
  );
  const said = useRef(new Map<string, TeamRowFacts>());
  const factsOf = useCallback(
    (agent: Agent): TeamRowFacts => {
      const before = said.current.get(agent.id);
      const next = teamRowFacts(agent, states.get(agent.id), ctx);
      const facts = before && samePlain(before, next) ? before : next;
      said.current.set(agent.id, facts);
      return facts;
    },
    [states, ctx],
  );
  const leadsTo = (agent: Agent): RowOpens =>
    rowOpens(states.get(agent.id), {
      work: presence.agent(agent.id)?.work ?? null,
      dm: dmOf.get(agent.id) ?? null,
      talks: startsDm(org, agent),
      connects: mayConnectAi(agent, meId, org),
    });

  const refetch = async (): Promise<boolean> => {
    const rest = Promise.allSettled([
      groups.refetch(),
      runs.refetch(),
      statuses.refetch(),
      dms.refetch(),
      approvals.refetch(),
      waitingAgain(),
      outages.refetch(),
    ]);
    const { isSuccess } = await directory.refetch();
    // Without the team it is over: the rest would only hold the page down for what isn't coming either.
    if (isSuccess) await rest;
    return isSuccess;
  };

  return {
    agents,
    states,
    waiting,
    work,
    groups: groups.data ?? NO_GROUPS,
    talked,
    /** Our direct conversation with an agent, once there is one. */
    dmOf,
    factsOf,
    leadsTo,
    /** With its departments, or the team would show whole and then split; a read of them that failed holds nothing. */
    loading: dir.loading || (groups.isPending && groups.failureCount === 0),
    /** The team didn't load: with nothing kept, there is none to show. */
    failed: directory.isError,
    error: directory.error,
    missing: directory.isError && !directory.data,
    /** Who works now has been read. */
    ready: !runs.isPending && !statuses.isPending,
    refetch,
  };
}

const NO_GROUPS: never[] = [];

/** A map worked out again, with the values of before wherever nothing in them changed; the map of before if none did. */
function useSameValues<T>(next: ReadonlyMap<string, T>): ReadonlyMap<string, T> {
  const kept = useRef<ReadonlyMap<string, T>>(new Map());
  return useMemo(() => {
    kept.current = reuseValues(kept.current, next);
    return kept.current;
  }, [next]);
}
