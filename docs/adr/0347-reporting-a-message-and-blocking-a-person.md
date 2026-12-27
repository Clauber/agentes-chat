# 0347. Reporting a message and blocking a person

- Status: Accepted
- Date: 2026-12-26
- Extends [0085](0085-workspace-roles.md) (who may do what) and [0298](0298-calls.md) (calls).
- Code: `packages/engine/src/message-reports.ts`, `packages/engine/src/person-blocks.ts`,
  `apps/server/src/routes/app/moderation.ts`; web `apps/web/src/components/moderation/*`, phone
  `apps/mobile/src/features/moderation/*`

## Context

An app where people write to each other needs a way to report what they write and to block who writes it (App Store
guideline 1.2). There was a feedback form about the app, and an operator can hold a workspace or close an account, but
nobody reading an abusive message had anything to press.

## Decision

### Reporting

1. **Any message somebody else wrote, a person or an agent, that the reporter can read.** Never one's own, nor a line
   the server or a connected app wrote. Report is the last entry of a message's menu, in red, and asks for one of six
   reasons and nothing else.
2. **It goes where feedback goes** (`feedbackDestination`): the server's own address (`FEEDBACK_EMAIL`), else the
   agentes.chat team's inbox. The apps say which of the two it is before it is sent, so the words are true on a server of
   one's own. The email carries the reason, the message as the server stores it and as the reporter may read it, whose it
   is, the reporter's name and address, and the ids. Its addresses and numbers are inert.
3. **With nowhere to send it, there is no Report.** A server with no address and the relay off has nobody to read one:
   `auth-config`'s `feedback` is false, the apps leave the entry out, and the route answers 404. Taking a report nobody
   reads would be a lie.
4. **The author isn't told, and neither is the workspace.** An administrator may be the one reported. The audit log has
   no entry.
5. The job belongs to no workspace, so holding or deleting it doesn't stop the email. The same report twice is one
   email, and a person sends as many an hour as they may send feedback.

### Blocking

6. **Between two people, in one workspace** (`person_blocks`). Agents aren't blocked: a person chooses not to write to
   one, and who may talk to it is its audience. It starts at the direct conversation's menu or after a report.
7. **Neither reaches the other alone.** Their direct conversation takes no message or call from either, and an
   agent can't be used to send one or to place the call. Both get the same refusal (`dm.unavailable`), which names no
   reason. Whoever blocked sees "You blocked Ana Souza" with Unblock in the field's place, over the history, which stays
   readable.
8. **Nothing the blocked one does notifies whoever blocked them**: a mention, a reply, a reaction, in any channel. Work
   still arrives (a task given, a request that waits), since the workspace goes on.
9. **In a shared conversation their messages are one line**, "Message from someone you blocked", each with Show. The
   apps fold them, not the server: the words are there for whoever asks. An answer that quotes them, and the last line of
   a channel or a thread in the lists, say the same line.
10. **Only the blocker knows.** `GET …/me/blocks` answers one's own list. Nothing says it to the blocked one, to an
    administrator or in the audit log.
11. **It ends with either of them.** Both columns point at the membership, so leaving, being removed or deleting the
    account drops the rows.

### Where it changes nothing

- **A personal workspace** (ADR 0159) has one person, so there is nobody to block. Settings still has the list, empty.
  Report is there, for what agents write.
- **A guest in a call** has no account and can't be blocked. Anyone of the conversation takes them out of the call.
- **A call in a channel** goes on with both: blocking stops the calls between the two, not a room others share.

## Consequences

- Search results, a message somebody else forwards and a passage they quote in their own words still show a blocked
  person's words. So does what an agent says about them.
- The blocked one can guess it from a direct conversation that no longer takes messages. The refusal is the one a server
  could give for other reasons, and nothing confirms it.
- An app older than this keeps showing the messages, and says the refusal in the server's words.

## What the app still has no filter for

Guideline 1.2 also asks for a way to filter objectionable content. What exists: GIFs are searched at the mildest rating
unless an administrator raises it, links in emails and confidential threads are made inert, the operator can read a
run's block for abuse, hold a workspace and close an account (ADR 0056), and agentes.chat Cloud may screen what a person
does on an agent's screen (ADR 0076). Nothing reads what one person writes or uploads to another before it is shown.
That is left for a decision of its own.

## Rejected

- A field for details. The message says it, and a form is one more reason not to report.
- Telling the workspace's administrators, or letting the reporter choose. It would be asked at the worst moment, and the
  wrong answer exposes them.
- Hiding the messages whole. An answer to nothing reads as a fault, and work happens in those channels.
- Folding on the server. Every read of every list would depend on who reads it, and Show would need a read of its own.
- One block for every workspace. Two people may have to work together in one and not in another.
