# 0357. External agents: one that thinks in its own program

- Status: Accepted
- Date: 2027-01-02
- Extends [0008](0008-agent-runs.md) (runs) and [0085](0085-workspace-roles.md) (who may do what)
- Code: `packages/engine/src/external-agents.ts`, `packages/db/src/schema/external-agents.ts`,
  `apps/server/src/routes/external-agent-api.ts` (what its program calls), `apps/server/src/routes/app/external-agents.ts`
  (connecting one), `tools/hermes-plugin/agentes` (Hermes' side), `scripts/external-agent` (the check of both)

## Context

Some teams already run an agent of their own, such as a [Hermes](https://github.com/NousResearch/hermes-agent) agent with its
memory, skills and tools on its own machine. They want to mention it or write to it here and have that same agent answer,
with no relay account in between, no app's tag on its messages and no second agent that imitates it.

## Decision

1. **It is an agent of the workspace** (`agents.external`), so the @mention list, direct messages, its audience, its
   channels, pausing, stopping and the audit log work as for any other. Only what thinks is different: its runs never
   reach a model, a tool or a computer of ours.
2. **The contract is the same for every program** ([docs/external-agents.md](../external-agents.md), version 1, in its address).
   The core names none, and what is particular to one is in its adapter, outside the core. The program calls us, never the
   other way round: it takes turns by long polling with a token of its own (`agx_`, shown once, kept as a sha256, for this
   one agent). There is no address to open on the other side and no webhook to sign.
3. **A turn is handed out under a lease.** Opening a session raises the connection's `epoch`; every call carries it, so an
   older connector is refused at once and two never answer as one agent. A lease that runs out, or a new session, hands the
   turn out again with a higher `attempt`. One turn at a time in a conversation, in the order they were asked, so a new one there
   tells its program that the one before is over. A turn with no reply ends after a day.
4. **The reply, the end of the run and the end of the turn are one transaction.** Sent again, it returns the message there
   is. A turn replied to but not acknowledged comes back as `settle`: acknowledge it, don't think again.
5. **Access is asked twice**, as a turn is handed out and as its reply comes: whoever asked must still read the conversation
   and be in the agent's audience, and the agent must be in the channel. Its own program keeps its own list besides.
6. **It gets what people write to it and nothing else**: not confidential conversations, other agents' requests, routines or
   files (only how many came). In a channel that is a mention, or a reply in a thread where it is answering that person: the router
   never picks it, and an unaddressed message in the main channel doesn't join its turn. Its reply starts no other agent, named or not, since it
   would start it with the authority of whoever asked. Its words are marked as written outside (`meta.readOutside`), so an agent of
   ours that reads them later weighs them as it weighs a web page.
7. **Its token is its owner's.** Whoever holds it reads what people write to the agent and answers as it, so managing
   connectors isn't enough: the agent's owner makes a new token (with no owner, who manages the agent), the owner or who
   manages it disconnects it, and to anyone else with that key it isn't listed. An administrator who needs its token takes the
   agent over first, which shows on the agent and in the audit log. The same transaction that changes the owner,
   archives the agent or removes the current token's issuer from the workspace revokes the token.
8. **No model or computer of ours is ever it.** It is in no call, since a model of ours would do the speaking, and the two
   places that ask one on an agent's behalf (`resolveBrain` and the model gateway's `stream`) refuse it, whoever calls them.
   It can't be duplicated, and a workspace with no other agent counts as one with no AI.
9. **Hermes' answer is what it sends, as final, in reply to the message it was asked with.** Nothing is taken for an answer
   because of where it goes: a schedule's report or a background job's news to the same conversation is refused, and so is
   what Hermes sends again after a restart, which doesn't say what it answers; the question is asked again instead.
10. **The Hermes plugin keeps an answer on disk before it sends it.** Killed before it had one, Hermes is asked again; killed
    after, the kept answer is sent. What people write never runs a command of Hermes.
11. **From here Hermes only talks.** Its tools run if they read its own skills or the public web. Every other call is refused
    before it starts, by name from a closed list, so a tool nobody thought of is refused too. That is why a question can be asked
    again after a crash. Files of its machine and its search over old sessions are refused as well: they would show one person
    what isn't theirs. Commands inside a skill don't run. A profile whose memory is an
    outside service doesn't connect, since that gives one person what another said.

## Consequences

- The adapter can reclaim unanswered work after a crash until the turn expires. Retrying a reply posts it only once.
- An agent owned by a role: somebody who leaves the role, and not the workspace, still knows a token they made. Make a new one.
- An agent that does things elsewhere doesn't do them from here. That takes a record of what was done that a reply can go by, and is a
  decision of its own.
- **What it says is the model's.** It is told that it can do nothing here and to say so, and nothing changes whatever it says. A model
  that says "it's paid" all the same is shown saying it: to the plugin that is the same as a text somebody asked for.
- One connector per agent. Ours answers only: what Hermes sends on its own (a schedule's report) is refused.
- There is no screen to connect one yet, only the routes (`tools/hermes-plugin/README.md`). Its conversations show no model;
  its page in the web app and the phone app still have the settings of a model, which do nothing for it. Neither offers
  a call with it.
- An older server ignores the new tables and column. With `external` set it would answer with a model of its own, so
  going back means disconnecting and archiving these agents first.
- Hermes 1.1 has a plugin SDK for platforms, and its catalog refuses submissions without it from 2027-01-31. The plugin is
  written for 1.0.4, installed by hand and not in the catalog; moving it is a change to `adapter.py` alone.
