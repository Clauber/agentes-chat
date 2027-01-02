# 0320. Delegate coding from a conversation

- Status: Proposed
- Date: 2026-12-19
- Amends [0215](0215-code-sessions.md)
- Builds on [0016](0016-connectors.md), [0053](0053-routines-unattended-work.md) and [0119](0119-mcp-server.md)

## Context

Teams already use coding apps that manage projects, checkouts, credentials and interactive permission requests.
They need to send a request from a conversation, answer questions and see the result in that same conversation.
An existing Code session may still hold uncommitted changes.

## Decision

Chat is the entry point for connected coding apps. During the transition, people who can reach a coding agent
on a computer or participate in an open session retain the original Code page on web and phone. From there
they can resume sessions and, with a compatible agent, start a session through the deprecated creation routes.
A short retirement note points to chat. On the web it links to the selected agent's conversation.
No session, checkout or conversation is migrated or deleted.

Migration 0480 adds an optional destination preference per workspace and agent, and a task per delegated request. The task
pins the provider, connection or computer, project, conversation, originating run and requester. A provider
lists projects, launches work, reads a turn, sends a message and interrupts it. T3 Code uses the workspace's
MCP connection. Orca uses the runner on a computer where the person can use commands. Both create a worktree.
From runner protocol 121, Orca briefs and replies travel separately from the command. Only a single
local Orca message command may receive this input. The command still goes through the command policy.
Older runners use a quoted here-document and may hold a task that mentions a Git push.
The [setup guide](../connected-coding.md) lists requirements and limits for each.

A person must be behind the request. The tools are absent from background runs, confidential conversations and
legacy code sessions. The gateway applies the selected connection's grants and approval policy or the computer's
code grant. Managed actions replace their corresponding raw MCP tools in that run. Direct session controls are
restricted to the requester with decision rights, or the requester of an agent configured to act without asking.
Native permission decisions stay in the coding app. A paired device's sharing rules apply to the requester for
each operation. A one-time device grant cannot authorize unattended monitoring.

The [app catalog](../../packages/providers/src/coding.ts) defines valid provider ids, names, connection kinds
and setup text keys. The API, database types and both clients use the same catalog. A typed
[registry](../../packages/engine/src/coding/registry.ts) binds each id to an adapter for its connection kind.
Discovery checks active workspace connections for the advertised launch tool and verifies the grants for
each operation. The runner reports the presence of the Orca CLI (`orca-ide` on Linux, `orca` on macOS)
without launching it, looking every minute, since a person sets Orca up while the store waits for it. On macOS the
command ships inside `Orca.app`, and the runner finds it there (`usualDirs`): registering it in Orca's settings is not a step.
Connecting Orca with a computer already paired never offers to pair it again nor asks for a folder: the store shows that
computer, the one thing it still needs (to be on, its commands allowed, Orca installed) with its button, and ends by
itself (`orcaSetup`). The agent can also use an explicit request, a prior session or a saved preference
to identify a candidate computer. Discovery reads local records without opening remote sessions or running commands.

The app store lists coding apps under Development. Each listing opens the existing team connection or
computer pairing flow. Settings → Apps shows the underlying accounts and computers. Connecting an app
creates no agent preference and grants no permissions beyond those of the underlying connection.

For new work the agent honors an explicit request, uses the project and optional preference to resolve
the destination and asks when ambiguous. Each destination has distinct tool names and its own approval
requirements. The gateway checks the app's operation map and grants again before use. Existing tasks
retain their original provider and target across preference changes. Revoking the underlying grants
removes access. A new protocol needs an explicit authorization path. An unknown id cannot fall back to
another provider.

Only T3 Code knows whether the environment supplies a default when a project has none. Its explicit
missing-model refusal precedes thread creation. On this refusal the same run asks the requester for a
model using the ordinary question card. An optional read grant allows the agent to offer available
models. The run keeps the approved brief off the card. A valid answer resumes the same task once,
after checking the requester, project and grants again, with the same request id and supervision.
The selection applies to this launch only. Skipping or canceling ends the pending launch. An uncertain
outcome never triggers a model question or an automatic retry.

Resolve an explicit project against the destination's live inventory by exact title, repository identity or
absolute folder. A preference can only fill an omitted project. An ambiguous name, a missing default or a
failed lookup stops launch. The agent can use the normal question flow to disambiguate. Check the requester's
own message and answers again at launch, after any approval, before creating a task or thread. Keep folder
paths out of project lists shown to the model and clients.

Project import is optional. A managed T3 Code action can register a folder supplied by the requester. With
both grants it can first clone a GitHub repository the requester supplied. Apply both actions' approval rules,
check the returned checkout before registration and leave uncertain writes for verification. Starting a task
still requires a fresh lookup and its own permission. Orca works with existing local repositories.

Each main-timeline request opens a named thread rooted at the agent's reply, followed and managed by the
requester. Its metadata carries the local task id. It may also reference the requester's original visible
message in that conversation. The client displays its text only while it is available in that chat's cache.
The private brief never serves as the displayed request. Two tasks from one run have separate roots and drafts.
Work requested in an existing discussion stays in that discussion. Both the original request and the coding
thread must remain visible to read the task.

The agent's acknowledgement is the thread root. A link under it shows the app logo and a single action
based on the task state and the reader's permissions. Questions, progress and results stay inside the thread.
The conversation's details list open threads of all kinds. Opening one uses the existing thread URL, read
state and message field. Project information, optional Git data and session controls live in details. Each
task in a shared discussion has its own details. The ordinary thread list handles search and navigation.

A plain follow-up by the requester in a dedicated thread addresses its agent. Messages for a teammate must
also stay out of a pending run. Shared discussions retain their normal routing. The agent can answer in chat
or send an instruction to the same session with the requester's authority. A direct send through the API still
records one person’s reply without starting another agent run.

A coding turn, the provider's inbox state and the local discussion have independent lifetimes.
A result or a T3 Code `settled` flag cannot close a shared discussion. Local close and archive leave the
remote worker running unless the person explicitly chooses to stop it. Archiving disables controls.
An update can land in a manually closed thread without reopening it. A person's reply reopens it.

A durable job reads updates after the agent's turn ends. A revision
and lease serialize changes. Committing a state change, its notice and the next job together prevents a late
job restoring an earlier state. Duplicate launches within a run share a request key. An uncertain launch becomes
a failure without automatic replay. An uncertain reply or stop is reconciled with reads. Losing access stops
updates. A workspace reset erases the destinations, tasks and queued jobs. Remote work stays with its provider.

Before posting an update the worker rechecks the destination, requester, agent, thread and grants. Reports
are outside content and cannot route new agent turns. The agent remains the author of record. Automatic
updates carry the task id and provider, so clients can label forwarded text independently from the agent's
own replies, even after a preference change. Status-only notices and older updates without a known source
use a generic update label.
The workspace MCP server returns fenced text and the local task id after checking conversation membership
and confidentiality. It never needs the external session handle or cursor.

The conversation API can list recent and active task references independently of loaded messages.
The reply and its details use the same permission-checked task read. The branch can come from the
coding app or the pull request. Line counts describe the GitHub pull request and exclude unpublished edits.

For GitHub links the server checks the agent's repository and pull request grants and calls the configured GitHub
API. The head commit's checks and combined status determine the displayed CI state. A missing permission,
partial page or empty set of checks cannot produce a pass. Completion of the coding turn and merging a pull
request are separate events.

## Addendum (2026-12-24): the session itself in the conversation

A link that says "Follow progress" makes people leave to see progress. The session now shows where it was asked for.

1. **The card.** Under the agent's message, in place of the one link, a card holds the session: its title and project,
   a trace of what it did, what it does now, and the one thing it waits for. A question is answered there with the
   app's own options. A finished session offers its review. The thread stays, one press away, and keeps the talk
   between people and the agent.
2. **The session.** The card opens it: on the web a panel that floats over the conversation without moving it, on the
   phone a screen of its own. It has the words said to and by the app, the work between them folded into one line,
   the files it changed, the checks and the pull request, and a field to steer it. T3 Code, Orca and Maestri open the
   same one. What an app doesn't tell isn't there: only T3 Code tells its steps.
3. **Steps** (`coding_steps`) are kept as facts: what kind of step, the file, command or search it was about, lines
   added and removed, when. The label is masked like every other text of a connected service. A command's output, a
   file's content and the code of an edit are never kept. The agent's private brief isn't either, and the panel says
   nothing of it.
4. **Read only while someone looks.** The apps have no push we could rely on, so a session is read again when a reader
   asks for it: at most every 3 seconds while it works, 8 while its pull request's checks run, 20 while it rests, one read for every reader and replica
   (`steps_at` is the lock). A session nobody opens costs the app what it did before, the poll of its state.
5. **A session of days** has thousands of steps. The trace groups them into the columns that fit, by time worked,
   and marks where a day starts. The panel opens on today, with each day before in one line.
6. **Code** is read when a file is opened: from GitHub once there is a pull request, with the agent's own grants,
   until then from the app's edits. A comment on a line is a message to the session that starts with
   `` `path:line` ``. It shows under its line with whether the turn that got it has ended.
7. **Merging** needs the person to decide for that agent, the agent's grant to merge on GitHub, and an open pull
   request. It merges the head whose checks were read, by a way the repository allows, or joins its merge queue. The
   server refuses while checks run or failed. It is in the audit log. Nothing merges by itself.
8. **Naming a session.** `#` also offers the person's own sessions, under the channels, from the apps they connected
   (item 9). `@` calls someone and `#` names a thing, so a session is never taken for someone to talk to, and an agent
   is always who one talks to about it. A channel's name comes first. Only that person sees the list.
   Sending the message shows that one session to that conversation (`coding_links`), for its members to read.
   What an agent of the workspace asked for there stays out of it. Only the person it belongs to can write to it. An
   agent in the conversation can read where it stands with `read_coding_session`, never its code. The message keeps
   `meta.codingRefs`, so a session that changes its title keeps its mention, with the title it had then: a message says
   it from the moment it is sent, before the session itself is read.
9. **Where sessions come from.** `#` knows no app. It asks each *session source* for a list, and a source can read a
   session and maybe write to it, stop it or tell its steps (`SessionSource` in `packages/engine/src/coding/source.ts`).
   T3 Code is one in code, since its answers need interpreting. Any other MCP server becomes one by a JSON in the
   `_meta` of the tool that lists its sessions, `chat.agentes/sessions`: which tools do what, and where its fields are
   (`declared.ts`, documented in `docs/session-sources.md`). We chose the server's own word over a list we keep, so
   nobody waits for a release of ours, and a mapping over a fixed shape, so nobody changes tools that already work.
   Typing calls the tools that look, so each must be one the workspace lists as only reading, or the source offers
   nothing. A server reached with a key counts too, for the person who connected it alone. What a mentioned session
   can take, and its app's name and picture, are kept with it (`coding_links.app`), so a card says who it is from
   while the app is away.
10. **An agent takes the request there** with `write_to_coding_session`. It writes with the person's sign-in and may
    change code on their computer, so it runs only in a run that answers that person's own typed words
    (`askedInOwnWords`, ADR 0250), never in one a colleague, a routine or the session itself started. Naming the session
    in the message that asks is the yes. Otherwise a card shows them the text, and they alone decide it. Then the server
    reads the session until its turn ends (`coding.report`, for 3 days at most) and tells the agent with a
    `coding_session` notice, its words marked as outside data. The agent says what came of it. We chose this over the
    app's name as something to call (`@t3code`): the person keeps one place to ask, and the agent knows the
    conversation. A
    session that changes state is announced to the conversation it was named in (`coding.session`, ids only), so its
    name says it is at work the moment the agent writes, with nobody polling a session at rest.

## Addendum (2026-12-26): how much the app does on its own

Every T3 Code session an agent started ran as `approval-required`, so a person answered the app for each edit and
command. People asked to choose. A coding app's connection now has a mode, `connector_connections.coding_mode`
(migration 0559), one of `CODING_MODES` in the [app catalog](../../packages/providers/src/coding.ts):

1. **`ask`** (what every session did before): T3 Code's `approval-required`. The app asks in its
   own window before each edit and command.
2. **`edits`**: T3 Code's `auto-accept-edits`. File edits go through, everything else still asks.
3. **`auto`** (the default): T3 Code's `auto`. The AI approves routine actions itself and asks about risky ones.
   OpenCode has no such judgment and always asks.
4. **`full`**: T3 Code's `full-access`. Edits and commands run without asking, with whatever the app reaches.

Only an app whose catalog entry says `modes` takes one (`takesCodingMode`). Orca and Maestri have none to give, and
their sessions are as before.

**Auto is the default, for existing connections too.** Supervised stopped a session at its first edit until a person
opened the app. The migration's column default gives every connection `auto`. It is a connection's starting value, never
a fallback: an app that takes no mode, and a launch whose connection or agent is gone, get an explicit `ask`.

**A refused mode steps down.** T3 Code refuses a mode above the access approved for the connection
(`runtime_mode_escalation_denied`) or one the provider lacks (`invalid_request`, "does not offer runtime mode"), before
it creates anything, so the same launch can go again with the same `clientRequestId` (`t3LaunchModes`):

- `auto` goes again as `auto-accept-edits`, then as `approval-required`: some providers have neither Auto nor
  Auto-accept edits, and a connection approved for supervised work refuses edits too. It never goes without a mode. T3
  Code's own default would then apply, and T3 Code ships with `full-access`: an AI without Auto would run commands
  without asking while the connection says Auto.
- `full` goes once more with no `runtimeMode`, so T3 Code's own default applies: the project's or the app's, never
  above the approved access. Nothing is above `full`, so that is never looser than what was chosen.
- `ask` and `edits` are never sent again.

A session never opens looser than its connection's mode. A launch that failed for any other reason isn't sent again,
since the thread may have started. A mode still refused fails with a message of its own
(`coding.launch.mode`).

**On the connection, not the agent.** The mode is the app's, so it lives where the app is: the connection's own dialog
(Settings › Apps, and the store's "Manage connection"), the same one that already knows it is T3 Code by its launch
tool. A row there, "Default thread permission", under "What they can do". A person looking for how much T3 Code asks
looks at T3 Code, not at an agent's computer settings. A task keeps its connection (`targetId`), so its launch reads
that connection's mode.

**It never widens the product's rules.** The mode is what the coding app asks inside its own session. It changes
nothing the Tool Gateway decides: the launch still needs the connection's grants, the start tool's approval policy and
the person behind the run, as above. The launching agent's approvals level (ADR 0173) narrows it: at `always` every
session launches as `ask`, whatever the connection says (`codingModeApplied`), because "Sempre perguntar" means every
change asks first. `risky` and `never` launch in the connection's mode. Routines and runs nobody is behind never
reach the coding tools, so no mode reaches them either.

**Full access is an explicit choice.** Only who may change the connection (`connectionFor(…, "change")`: who manages
connectors, for the team's) sets it, through `PUT …/connectors/custom/{serverId}/coding-mode`, and only on a connection
whose server lists a coding app's launch tool. No agent tool, import or default of ours sets it. In the apps, the other three
save at once, Full access only from its own danger button after a sentence that says what it does. Each change is a
`coding.mode_changed` audit row on the connection with `from` and `to`.

**Read at every launch.** The mode is read as a launch calls the app (`launchCodingMode` in `access.ts`), a launch
resumed after a model question included, so a narrowed mode applies at once. A session already running keeps the mode
it started with: T3 Code fixes it at launch. In `ask` and `edits` the model picker offers only providers that run in the
mode (`t3Models`), since another would refuse it. In `auto` and `full` it offers them all.

## Addendum (2026-12-28): a refusal is not a lost reply, and whose pull request it is

1. **T3 Code can say no.** It takes no message, answer or stop for a session that runs with more access than the
   connection was granted, which happens once someone switches a session we started from Supervised to Full access.
   We read that as a lost reply: the card said the app was disconnected and the agent asked for another approval,
   which ended the same way. A refusal we know (`CodingRefused`, by T3's error code) now leaves the session as it was,
   and tells the agent and the person why and what to do: set the session back to Supervised or go on in T3 Code. The
   words are ours, never the app's. Any other failure is still a reply that may have been lost.
2. **We don't ask for more access.** Starting sessions or connecting with Full access would let messages through, and
   would let an agent of the workspace steer an unsupervised worker on someone's computer. That is the person's call,
   made in T3 Code.
3. **A pull request is the session's when T3 Code links it.** With none linked, one cited in the answer counts only when
   it is of the project's own repository, under any name T3 Code gives its remotes (a fork's is often opened
   upstream). A session that read someone else's pull request to compare used to show that one's state and lines as its
   own work. When T3 Code can't say which repository the project has, no cited link is taken.

## Addendum (2026-12-30): several sessions in a thread, and work one agent passes to another

A thread took one session for good. Even after it ended, the next request there was refused and sent back to the main
conversation. A request that reached the coding agent through another agent opened nothing: the two agents' own
conversation has no person in it, so the agent looked for a way around, such as a routine. This amends the paragraphs
above that bind a thread to one session.

1. **A thread holds several sessions.** A follow-up goes on in the session it is about. New work, or work on another
   project, opens another session in the same thread, whether the first one ended or not. A start in a thread that
   already has sessions is refused once, with their list, and goes through with `separate: true`. We chose that over
   opening at once because a follow-up mistaken for new work leaves half of a change in each of two worktrees. When the
   person's words don't say which session they mean, it is the newest. A launch the app never confirmed no longer
   counts, so the person can ask again in the same thread. The agent never does it on its own.
2. **Asked through another agent, a session opens where the person asked.** `codingPlace` (`place.ts`) finds that
   conversation as the cards of a consulted run do (`consultationOrigin`, ADR 0034). The card, the questions and the
   results are there, by the agent that does the work. Asked a question, that agent tells the one that asked only that
   the session is open. Handed the work (ADR 0121), it reports to the person right there, so the card is its report and
   nothing follows it unless the agent has more to say. The task of that work then waits in review: the agent's turn is
   over and the session goes on.
   The app and the project come from the person's own message to the first agent and from their answers along the way,
   never from what one agent wrote to another. The coding task keeps the run the person asked and the root of its thread
   (`coding_tasks.asked_run_id`, `asked_root_id`), so an outside app that waits on a request gets the session that request
   opened and not a later one of the same thread. With no person behind the chain, or none who reads where it started,
   nothing opens, as before.
3. **Who goes on with it.** The same person, and nobody else. In the thread opened for the session, their plain message
   reaches the agent that runs it even when that agent isn't in the channel. An agent in the conversation sees the
   sessions of the others there and passes a request on to the one it belongs to. The agent that was asked sees only its
   own: it isn't in the conversation.
4. **Sealing either conversation hides the task**: the one where the person asked and the one in which the agents talked
   (ADR 0190). A request sealed before its session opens, such as while a person decides on the approval, opens nothing
   and leaves no card.
5. **Several projects in one request** each get their session. The one the agent chose is checked against all the
   projects the person named, not only the first.
6. **What would be refused is refused before a person approves it.** A start, a message or a stop is checked first
   (`checkCall`): the project, the app, whose session it is, who asked for it, whether it ever opened. The approval
   names the session it is about, since a thread can hold several. The launch still checks its project again once
   approved.
7. **A person's change waits for a read in flight.** A working session is read every few seconds under a lease, and a
   message or a stop that met one failed. It now waits for the read to end, up to 10 seconds, and only then is access
   checked: it can be taken away meanwhile.
8. **On screen**, a thread opened for one session has its name, state and controls in the header. Once it holds another,
   the header is a plain thread's and every session shows as its card, the first one's under the agent's words. The
   card of a session a consulted agent opened is for the person, as its questions and files are: it stays in the
   conversation when that agent's words fold into its colleague's (ADR 0034).

## Addendum (2027-01-02): channels where agents reply in threads

A channel can have its agents answer in the thread under what they were asked (ADR 0214). A session asked for in the
main conversation ignored that: its card was posted in the channel, away from the answer.

1. **The session opens where the answer goes**, by the one rule every other card follows (`replyThreadOf`), also when
   another agent passed the request on. In such a channel that is the thread under the request, which becomes the
   session's thread; everywhere else the agent's reply still roots a thread of its own.
2. **The card may be the first reply there.** The thread then counts as opened by it, so the channel shows its one line.
3. **It is still a request of the main conversation.** The next one is new work and gets its own thread, and a later
   message of the channel can go on with the session. The thread was started by a person's message, so it keeps a
   shared discussion's routing: a follow-up that names nobody goes through the router.
