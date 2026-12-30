# 0350. A connected app can be only for some roles and people

- Status: Accepted
- Date: 2026-12-29
- Extends [0016](0016-connectors.md) (connectors in two layers) and [0085](0085-workspace-roles.md)
  (roles).
- Code: `packages/engine/src/connectors/audience.ts` (the rule), `personal-use.ts` (who is behind a run),
  `tools/gateway.ts` (where it is enforced), `packages/client/src/lib/app-audience.ts` (its words), `AppAudience.tsx`
  in the web's `components` and in the phone's `features/connectors`.

## Context

An app is connected once for the team and then given to agents. Whoever could create an agent could give it every
connected app, and whoever could talk to an agent used what that agent had. A workspace that connects its finance
system and its support desk had no way to open one to a role and keep the other closed: the only answers were not
connecting it, or trusting nobody would ask the wrong agent.

## Decision

### 1. Each team connection says who it is for

`connector_connections.audience_everyone` (true unless changed), `audience_role_ids` and `audience_user_ids`: everyone,
or the people who hold one of the roles or are named. It is a list of who may, never of who may not: with a list of
refusals, a person with two roles would need a rule for which one wins, and a new role would start with everything.

An app connected later starts as everyone's and is in the list by itself. A personal connection has no audience, it is
its person's.

### 2. What it closes

For who isn't on the list:

- the app isn't there: not among the connections, not in the catalog of what an agent may get;
- they can't give it to an agent, of theirs or anyone's, nor through the assistant, a template or a copy of an agent;
- **an agent doesn't use it in work for them**, whoever gave it the app. The Tool Gateway asks on every call, on every
  brain, and the tools aren't listed in that run. The git proxy asks the same for a computer.

"In work for them" is the person behind the run (ADR 0144) and everyone who steered it since: one of them outside the
list closes the app for the rest of that run, or a message sent mid-run would borrow someone else's access. With nobody
behind it (an event, a webhook), only an app that is everyone's is used. A routine has its creator behind it, and a
background task whoever the run that started it has. The agent is told the app isn't open to who asked, so it says so
instead of looking broken. That reply ends its turn: the check that sends an agent back to try other ways doesn't, since
none opens the app.

On an agent's computer nothing says which of its work runs a git command, so the proxy asks for all the agent does now:
its runs, its background tasks and the code sessions being made ready. One of them for someone off the list closes that
Git host to the agent until it ends. And where GitHub is only for some people, no token of the GitHub App goes to a
computer for its own fetches ([0116](0116-git-clones-straight-from-github.md)): all of it goes through the proxy, which asks each
time. A turn for someone off the list isn't told of the agent's repositories there, nor updates them.

Outside a run there is a person, and it is asked of them: a skill, notes or an agent brought from a private link, the
list of repositories, a code session, a coding task's files and its merge, a webhook added to a repository. What the
server does by itself asks for whoever asked for it: a skill's daily update for who turned it on, a coding task's checks
for who asked for the task, a routine on pull requests for its creator, when it is saved and again before each firing.

The wiki's Git sync ([0319](0319-wiki-git-sync.md)) uses a team account too, so it asks the same: who sets one up, or
runs it now, picks among the accounts that are for them, and a scheduled run asks for the member who set it up. Closed
to them, it stops and says its account needs attention.

Who leaves the workspace leaves every list, and so does a role that is deleted. A list left empty stays empty: it is
nobody's until who manages connectors says otherwise, never everyone's by accident.

An agent keeps the app in its settings when the list narrows: it goes on using it for who is on the list.

### 3. Who decides, and that they aren't let in by it

Who manages connectors (`manage_connectors`), the owner and administrators included, sees every app and sets who it is
for. They don't use one, or give it to an agent, without being on its list. They may add themselves, and that is in the
audit log (`connector.audience_changed`), which is the point: access to a closed app is a decision someone took, not a
side effect of being an administrator. They may always take an app off an agent or give it less.

Choosing "Restricted access" on an app that was everyone's starts its list with whoever chooses it, in both apps: without that,
the first thing they met after closing an app was being refused as they gave it to an agent. They are on the list by
name, in sight, and may take themselves off before saving.

### 4. Where it is set

With the app, in Settings › Apps: "People with access" is a row of the app's own dialog (on the phone, of its screen),
beside the agents that use it, and of connecting's last step, so an app can be closed before anyone asks an agent for
it. The list says when an app's access is restricted, and the row names who has it. It is the kit's `AccessDialog`:
everyone or restricted access, then the roles and the people. It was first drawn as a list under Settings › Roles and moved before it shipped: who opens a
role is thinking of what the role may do in the workspace, and nobody looks for an app there.
An AI app connected to the workspace reads and sets it with the same permission (`read_connectors` `audiences`,
`connect` `audience`).

## Not covered

- A repository already cloned stays on the agent's computer, and so does a token it was given before the list narrowed,
  for its hour. What an agent may read of its own disk is its own, whoever it works for: an agent for a closed
  repository is one for the people it is for ([0085](0085-workspace-roles.md), who can talk to an agent).
- Mailboxes (`mail_accounts`) and databases have their own rules per agent and keep them.
- Someone on the list may post what an agent read for them where others read it. The list says who may ask, not who
  may see an answer.
- A per-action list by role (read for one, write for another): levels stay on the agent (ADR 0016).

## Consequences

Every workspace starts as it was: every connection is everyone's. A tool of a closed app refuses with
`tool.not_for_person`, giving one to an agent with `connector.not_for_you`, and a routine waiting on its events with
`routine.connector_not_for_you`.
