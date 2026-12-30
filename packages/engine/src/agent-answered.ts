import { type SQL, sql } from "@agenteschat/db";

/**
 * SQL: the agent's AI finished an answer since `since`. The one proof that a refused key, a spent credit or a full plan
 * is over: its state says nothing of them (`agentAiState`). Only a run that ended `done` counts: a turn its plan cut
 * midway records its tokens too, and may then be let go with no answer (`closeParked`). Never a routine's on a model of
 * its own (ADR 0331), which goes on while the agent's is refused, nor the right hand's, who thinks for each person with
 * their own AI.
 */
export const agentAnsweredSince = (orgId: string | SQL, agentId: string | SQL, since: SQL) =>
  sql<boolean>`exists (select 1 from usage_records answered
    join agents answerer on answerer.id = answered.agent_id
    join agent_runs ran on ran.id = answered.run_id and ran.status = 'done'
      and ran.transcript->'catchUpTriage'->>'outcome' is distinct from 'closed'
    where answered.org_id = ${orgId} and answered.agent_id = ${agentId} and answered.kind = 'agent'
      and not answered.partial and answered.created_at > ${since} and answerer.builtin is null
      and not exists (select 1 from routine_runs fired join routines own on own.id = fired.routine_id
        where fired.agent_run_id = ran.id and own.model is not null))`;
