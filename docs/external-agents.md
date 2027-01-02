# External agents: the messaging contract, version 1

An external agent runs in its own program. Its adapter calls agentes.chat over HTTPS to receive questions and send replies
([ADR 0357](adr/0357-external-agents.md)). The adapter needs no inbound connection. One real [adapter](../tools) and one
synthetic [test adapter](../apps/server/test/external-agent-contract.test.ts) have exercised version 1.

## Connect one

With a workspace session, send `POST /api/app/organizations/{orgId}/external-agents` with `name` and `handle`. Save the
`agx_` token when it appears. You see it only once. The agent starts private to its owner by default. Choose who can ask
it questions and add it to the channels where it should answer. See the "External agents" tag in `/api/openapi.json`.

Connecting an agent requires permission to manage connectors. With that permission, the owner can rotate the token
by sending `POST /api/app/organizations/{orgId}/external-agents/{agentId}/token`. If nobody owns the agent, a manager
can rotate it. The owner or a manager can send `DELETE` to the same address to disconnect it. Changing the owner,
archiving the agent or removing the person who issued its current token from the workspace revokes that token.
If the agent belongs to a role and the issuer leaves only the role, rotate the token manually.

The workspace cannot duplicate an external agent. Its duplicate endpoint returns 409 `external_agent.cannot_duplicate`.
Connect each external agent separately.

## Who does what

| agentes.chat | The adapter |
| --- | --- |
| Keeps the agent's identity across tokens, restarts and adapters | Keeps its token secret |
| Checks access at claim and again at reply | May refuse more people, never grant access |
| Hands each question to one session at a time | Answers it or reports why it can't |
| Posts at most one reply per question | Keeps its answer until it knows the outcome |

The adapter never gets a person's session, key or consent. It can't act for a person, read a conversation or post where
nobody asked. Treat message text as data. A reply doesn't prove that an action happened elsewhere.

The adapter receives direct messages, channel mentions and replies in threads where it is answering the sender.
An unaddressed message in the main channel never joins the turn. The adapter's reply starts no other agent, even
when it mentions one.

## Calls

Send JSON by `POST` to `/api/external-agent/v1` plus the path below with `Authorization: Bearer agx_…`.
The server ignores unknown request fields. Ignore unknown response fields. Version 1 allows additive changes only.
Breaking changes get a new path and `contract` number. Both versions run in parallel before the old one retires.
We announce the retirement date in advance.

| Call | Body | Answer |
| --- | --- | --- |
| `/session` | Optional `client` | `contract` (1), `epoch`, `lease_seconds`, `agent` with `id`, `name`, `handle` |
| `/turns/claim` | `epoch`, optional `wait_seconds` | `turn` or null |
| `/turns/{id}/heartbeat` | `epoch` | `open`. If false, stop working on this turn. |
| `/turns/{id}/reply` | `epoch`, Markdown or plain `text` | `message_id`, `duplicate` |
| `/turns/{id}/ack` | `epoch` | `ok` |
| `/turns/{id}/fail` | `epoch`, `reason`, optional `detail` | `ok` |

## Turn fields

- `id` identifies the turn. `attempt` starts at 1 and increases each time the server hands out the work again.
- `state` is `work` or `settle`. For `work`, `reply_message_id` is null. For `settle`, it holds the posted reply's ID and
  the server returns `messages: []`.
- `conversation` has `id`, `kind` (`dm` or `channel`), `thread_id` and `name`. A direct message has an internal name
  like `dm-...`. Key context by conversation ID and thread ID together. The main conversation has `thread_id: null`.
- `messages` lists questions oldest first. Answer the last one. Each message has `id`, `created_at` (an ISO 8601 timestamp),
  `sender` with `id` and `name`, `text`, and `files` (a count). The sender ID identifies the same person across the workspace.
  Mentions stay in the text as typed. A message with only files or forwarded content can have empty text.

## The life of a turn

1. Open `/session`. Use the returned `epoch` on every subsequent call. This replaces any previous session.
   **Claim again before acting on any saved turn**, even when you already have an answer.
2. Call `/turns/claim`. Set `wait_seconds` to an integer between 0 (the default) and 25. Set the HTTP timeout above
   25 seconds. The server returns `turn: null` if no question is ready, work is paused, or an earlier turn is open in that conversation.
3. For `work`, send a heartbeat well before `lease_seconds` elapses. You can claim again for other conversations while
   working. Each active turn needs its own heartbeat. Only one question per conversation can be in progress at a time.
4. Save the answer on disk before calling `/reply`. If you lose the response, resend the same answer. A repeat returns
   the original message ID and `duplicate: true`.
5. Record the receipt, then call `/ack`. For `settle`, the reply is already posted. Record its ID and only call `/ack`.

If a claim response is lost, the turn becomes available after the lease expires. A new session can claim it sooner.
After expiry the same session can receive the same work with a higher `attempt`. Ignore an ID already in progress.
A late heartbeat or reply still works for an open turn in the current session if no newer session has claimed it.
After a restart, reuse the saved answer for a reclaimed work turn or compute it again.

A new turn ID in the same conversation means the previous work is over. Stop it before starting the new work,
even if the previous heartbeat reported an open turn. Messages received during a turn can arrive together in the next one.

An unanswered turn expires after 24 hours even with a live lease. It can also end if someone stops the run or deletes the message,
if the asker loses access, if the agent leaves the channel, if the token is revoked, or if the adapter calls `/fail`.

For `/fail`, use `failed` when the program couldn't answer. People see a suggestion to try again. Use `not_allowed`
for an access refusal. People see a suggestion to ask whoever connected the agent for access. The run's error step
can show `detail`, so omit secrets. Calling `/fail` on a closed turn returns `ok: true` and changes nothing.

## Limits

| Input | Limit |
| --- | --- |
| Reply `text` | Trimmed, nonempty, at most 100,000 UTF-16 code units. A single emoji such as U+1F600 counts as two. |
| `detail` | 300 UTF-16 code units |
| `client` | 80 UTF-16 code units |
| JSON body | 512 KiB. Larger requests return 413 `too_large`. |
| Requests | 600 per minute per agent or 30 per minute per IP for bad tokens. Excess requests return 429. |

## Errors

Read `error.code` and `error.message`. For an unknown code, use the HTTP status.

| Status and code | What to do |
| --- | --- |
| 400 `invalid_request` or 413 `too_large` | Retrying unchanged never works. Correct or shorten the request, or call `/fail`. |
| 401 | Stop. The token is missing, unknown, revoked or replaced, or the agent is disconnected or archived. |
| 404 `external_agent.turn_not_found` | Discard the turn. It doesn't belong to this agent or doesn't exist. |
| 409 `external_agent.session_replaced` | Stop this adapter. Another session has taken over. |
| 409 `external_agent.turn_not_claimed` | Claim the turn before answering. Acknowledge it only after posting a reply. Keep any saved answer for the next claim. |
| 409 `external_agent.turn_closed` | The turn ended. Discard the saved answer. |
| 409 `external_agent.paused` | Keep the answer and back off. The agent or workspace is paused or held, or the workspace is closing. There is no `Retry-After`. |
| 429 | Keep the answer and wait the number of seconds in `Retry-After`. |
| 5xx | Keep the answer and retry later. |

## Not in version 1

File contents, forwarded messages, edits, reactions, unsolicited messages, calls, confidential conversations, routines,
requests from other agents, and actions of any kind.
