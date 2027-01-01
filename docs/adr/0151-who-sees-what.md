# 0151. Who sees what: one audience for tasks and wiki pages, and administrators see every channel

- Status: Accepted (built)
- Date: 2026-11-06
- Extends: ADR 0023 (wiki addenda), 0085 (roles), 0121 §4 (Mostrar para todos), 0125 (channels by role), 0145 (task conversations)
- Code: engine `task-access.ts` (`Audience`, `taskSeenSql`, `taskReaderSql`, `taskReadersAmong`, `adminChannelSql`, `audienceOfConversation`), `issues.ts` (`IssueAudience`, `personSees`, `agentReaches`, `agentReachSql`, `canSee`, `seenByConversation`, `seenByConversationSql`, `nameableIn`, `keepFilesWithTask`, `dmsClosedTo`, `setIssueAudience`, `announce`), `issue-tools.ts`, `wiki-tools.ts`, `requester.ts` (`visibleToField`, `chosenAudience`), `wiki.ts` (`chosenCols`, `setWikiPageAudience`), `wiki-links.ts`, `channels.ts` (`requireChannelAccess`, `readableChannelIds`, `listChannels`, `channelCard`, `joinChannel`), `search.ts` (`userVisibleChannels`, `issueSearchScopes`), `messages.ts` (`mentioned_people`), `notification-producers.ts` (`inChannel`), `artifacts.ts`, `calendar.ts`, `team-week.ts`, `agent-audit.ts` (`callSubject`, `hiddenFrom`), `authority.ts` (`runPerson`); adapters `search.ts` (`visibleIssueScopes`); server `routes/app/issues.ts` (`PUT …/issues/{id}/audience`), `routes/app/wiki.ts`, `routes/app/schemas.ts` (`AudienceChoice`), `realtime/ws.ts`; client `lib/who-sees.ts`, `lib/channel-access.ts`; web `components/WhoSees.tsx`, `wiki/WikiAudience.tsx`, `pages/IssuePage.tsx`, `pages/NewIssueDialog.tsx`, `pages/ChannelPage.tsx`, `components/Sidebar.tsx`, `components/AgentActions.tsx`; phone `features/shared/WhoSees.tsx`, `apps/mobile/src/features/wiki/WikiWhoSees.tsx`, `features/issues/*`, `features/chat/ChatScreen.tsx`, `features/chats/ChatsScreen.tsx`; migration `0234_task_audience.sql`

## Context

A task had two states: the workspace's, or tied to a conversation (`issues.channel_id`), and only people of that conversation saw it, administrators included. Nobody could keep a task to themselves or show it to two colleagues. Admins couldn't see private channels at all, which doesn't fit a work environment: the owner's rule is Discord's, administrators see every channel, and DMs between other people stay private.

## Decision

### 1. One audience: everyone, only me, specific people

`Audience` is `{ mode: "everyone" }` or `{ mode: "people", userIds }`. "Only me" is a list of one, so it needs no state of its own. Administrators (the `administrator` key and owners) always see, wherever the list points. This is the wiki's model already (`restricted` and its lists), so a task takes the same two columns and a page needs no new one. Drive files, Painéis and missions keep their own rules (§8).

### 2. Tasks

`issues.restricted` and `issues.audience_user_ids`. A task's audience is one of three, exposed as `IssueView.audience`:

- `everyone`: `channel_id` null, or a public channel.
- `people` with `channelId`: tied to a DM or a private channel. Those people are whoever is in it now, as before this ADR, so joining and leaving keep working with nothing to sync.
- `people` with no `channelId`: `restricted`, the list.

**Existing tasks don't move.** A tied task shows as specific people, with the conversation's names, and stays live. Writing a snapshot of members would have let someone removed from a private channel keep its tasks and left someone added later out, and neither is what those people expect. Migration 0234 only adds the columns. Changing who sees a tied task unties it: the chosen list replaces the conversation.

Anyone who can edit a task, which is anyone who sees it, changes it (`PUT …/issues/{id}/audience`). Whoever changes it stays in the list unless they're an administrator, and a person assigned to it stays too, so nobody loses a task by surprise. Assigning someone outside it is refused with `issue.assignee_outside`, which says to add them first. Limiting a task limits its steps at every depth; showing it to everyone leaves its steps as they are, so a step someone kept back isn't shown. A step with a list of its own keeps it, so limiting a task to more people never opens a step, and a step that took its list from the task goes on following it. A person assigned to a step stays on that step. A new step follows its parent.

A file its author brings to a limited task, not yet in any conversation, moves to the task's conversation, on creating the task, on a comment and on limiting it: the Drive would otherwise show it to the workspace. Someone else's file, or one that lives in a conversation, stays where it is.

### 3. What an agent picks and reaches

From a public channel a task is everyone's, from a DM or a private channel it's tied there, and from a task's own conversation it follows that task (`conversationOf`). The agent may pick otherwise with `visible_to` (`requester`, `everyone`) when a person is behind the run; with nobody behind it, nobody asked for it to reach further. A routine's creator counts for `requester` alone: limiting it never publishes what a conversation holds. The tool's answer says who sees it and tells the agent to say so. Its receipt carries `params.audience`, but the line under the reply doesn't show it (each change there is one line): who sees the task is changed on the task. A receipt is read by the whole conversation, so where not everyone there sees the task (`nameableIn`) it carries no title, the tool's answer tells the agent not to repeat the task there, and "Ada took issue #24" isn't posted in the channel of a message whose task was limited since.

By id, an agent working for a person reaches what that person reaches (`canSee`, the rule ADR 0145's files follow). In a list (`list_issues`, `openTasksBrief`) it shows a limited task only where everyone in the run's conversation sees it (`seenByConversation`), since what it says reaches them, and never in a public channel. With nobody behind the run it keeps its own reach: what's tied to its conversation, and its own task from there.

A wiki page keeps its stricter rule (a run reads a page only if everyone in the conversation sees it, ADR 0023 addendum): a page's text goes straight into answers.

### 4. Wiki pages

The same three options on a page and on a new page, for anyone who edits it (`setWikiPageAudience` with `audience` alone). Choosing agents or editors still takes `manage_roles`, in the full Acesso dialog, a click away. A page is still kept inside its folder's audience. Administrators now always see a page; before, only owners did. An agent's page takes `audienceOfConversation`: the list of the people there from a DM or a private channel. It had no live link to the conversation, because a page outlives the talk it came from. Amended 2026-12-28, for a private channel: such a page, and one a person saves from a message there, keeps the channel (`wiki_pages.audience_channel_id`), and whoever leaves the channel stops seeing it, while someone who joins later isn't added. Choosing its access by hand ends that link. Saving a private channel's message into a page others read is refused with `wiki.wider_audience` until the person says they know. Also amended that day: a routine writes in a room no person reads, and its page was everyone's even when it reports to a private channel, whose messages it reads. Such a page is now for that channel's people (`madeFrom` in `wiki-tools.ts`). One that reports to its creator's DM or to an open channel makes a page for everyone, as before, inside its folder's audience.

### 5. Administrators and channels

`requireChannelAccess`, the one check for reading a channel, lets an administrator into every `channel`, never a `dm`. `task` conversations follow their task, and nobody joins one. The rest follows from the same rule: `readableChannelIds`, `userVisibleChannels` (search, memory, calendar), `currentSubscriptions`, Drive (`personCanRead`, `personReadableChannels`), a wiki backlink, the weekly card, a channel's threads (`queryThreads` with a channel; the Threads page stays their own), missions (`missionScope`), a mention (`mentioned_people`: named, never by `@everyone`) and its notification (`inChannel`).

A DM between other people stays closed everywhere. A task tied to a DM is shown to an administrator, the task, not the DM: `issueFromMessage` checks the message, not the task, search reaches the DM's tasks through `visibleIssueScopes`, read only on tasks' documents, and what its work asks in the DM stays off the card for who isn't in it (`dmsClosedTo`).

**Where they appear.** Discord lists every channel in an admin's sidebar. We list them too, in `listChannels` with `seenAsAdmin`, but keep them off the sidebar, as the owner asked: one "Outros canais" row with a count opens a menu of them, the palette finds them, and the channel being read shows in the list while open. The phone lists them at the end of the home. Opening one reads it at once, with no unread counts, and "Entrar" takes the composer's place: an administrator reads without joining and joins to talk. The API lets an administrator post without joining; the apps don't offer it.

### 6. Reaching people in real time

A limited task's events go to its people and to administrators on their own topics (`userTopic`), never to the workspace; a tied task's also go to its conversation. Changing the audience sends one org broadcast, `issue.audience`, with only the id: everyone's boards read again, and what they get is what they may see. Who loses a task loses its notifications in the same transaction, its steps' too, and a socket subscribed to its conversation drops it at once (`membership.revoked` with the channel, the same event as leaving a channel). An open task's page reads again and goes.

Search: a limited task's document carries its own id as its scope (`channelIds: [id]`), so no channel reaches it, and `searchForUser` passes the tasks a person sees as `visibleIssueScopes`. An adapter that ignores the field keeps them out, the safe side. A task's document follows a change a moment later, so `searchForUser` also checks each task hit against the task.

### 7. The audit log

`view_audit` is a role key: administrators hold it by default and any role can be given it. `listAudit` shows everything to administrators. For anyone else, a row about a task or a page they don't see loses its details, keeping that something happened: `hiddenFrom`. A title reaches the log in the `tool.call` rows of `create_issue`, `update_issue`, `comment_issue`, `create_wiki_page`, `update_wiki_page` and `link_to_wiki` (their `input` and `title`), and in `wiki.page_*` rows (`slug`, `title`). `details.about` now says what such a call wrote. An older row, or a failed call, goes by its conversation: who doesn't read it doesn't get what was typed there. People's task changes write no title to the log.

### 8. What stays as it is

- **Drive files.** A file's audience is its conversation (`artifacts.channel_id`), read in `personCanRead`, the list queries, `agentReaches`, sharing and search. A list of people there is a second path through all of them, not the same small change. Administrators reach channel files through §5. A limited task keeps its author's files (§2); someone else's linked file keeps its own audience. ADR 0157 adds that second path: a file's sharing, on top of its conversation.
- **Painéis.** They already offer workspace, only me and roles (ADR 0135 §8). A `private` board is its owner's alone, administrators included, and what an admin sees they also edit and delete, so opening it is a decision of its own.
- **Rotinas.** Their audience is who may see the run's conversation and its creator; they already follow `requireChannelAccess`.
- **Missões.** They live in a channel, so they follow §5, in their list too.
- **Channels.** Not redone: membership, role audiences (ADR 0125) and the exceptions (ADR 0134) stand.

## Addendum, 2026-12-28: an agent answers with what the person takes part in

§5 lets an administrator open every private channel, and an agent acts with the permissions of whoever asks. Together they meant that an administrator's right hand answered with private channels they had never been in, without them having opened anything: a search about one subject brought other people's conversation about it. A team that keeps payroll or a partnership in a private channel reads that as a leak, whoever asked.

So, for an agent working for a person, being an administrator opens nothing. It reads the channels they are in or that a role gives them, the pages, tasks, files and boards that reach them, and what they made themselves. Not even the names of the others are in its turn. The app stays as it was: an administrator still opens any channel, page or task there, and the right hand says so when asked for one.

`packages/engine/src/own-reach.ts` holds the rule. The checks of who reads something ask `adminReads`/`adminReadsSql` and no longer the `administrator` key; the Tool Gateway runs every tool, and `buildRunContext` the text of a turn, inside `withOwnReach`, where those answer no. A new tool can't forget it.

Two questions keep the app's answer, through `inTheApp`:

- **Who would read what the agent writes.** An administrator may open the private channel it answers in, so what it brings there still has to be theirs to read too.
- **What a change does to other people.** Who hears of it, whose notification goes, who a mention reaches.

What a person may do through an agent doesn't change: an administrator can still tell it to act on a channel, by naming it. The day's and the week's cards of the right hand (ADR 0137 §9, §14) are its words too, so they count what their reader takes part in. A person's own AI app, connected over MCP (ADR 0119), is the person using the app, not an agent of the workspace: it keeps the app's rule.

## Addendum, 2026-12-31: a private channel opens to an administrator's right hand when they ask for it by name

The addendum above also closed what an administrator asked for in so many words: told to look in a private channel they aren't in, their right hand sent them to the app, which opens it. What it was for is that nothing they hadn't looked for comes out. That stays, and asking opens.

**What opens.** A private channel they aren't in, and a page, task or file limited to others, for one reading call at a time, when two things name it (`packages/engine/src/asked-for.ts`):

1. the call: `read_conversation`, `search_context` with its `channel` (an input only the right hand has), `get_summary`, `expand`, `read_call_transcript`, `read_wiki_page`, `list_issues`, `read_artifact` or `list_artifacts`, whose input names it, by its name, id or link, or gives its title;
2. the person, in what they typed for this run: its name or title, its number, its id or a link. A short answer ("yes, look there") counts with the message or the card it answers. While the previous answer read it, a question that goes on from it needs no name again.

Naming a channel asks for what is in it: its threads, calls, tasks and files. The call's ids go with it into `withOwnReach`, and for those rows alone `adminReads`/`adminReadsSql` give the app's answer, so the administrator's right is asked again at each read.

**What never does.** A search, a list, the prompt of a turn, the day's or the week's card: they name nothing, so they stay closed with no check of their own. A member, for whom the app opens nothing either. Any other agent, also when the right hand gives it the work. A routine, even in its creator's own words. A request made aloud in a call. A conversation others read, or an answer a guest hears. Words somebody else wrote: a message passed on, text from outside, one posted with a token. Other people's direct messages, which the app doesn't open. Limited boards stay as they were.

**That there is something.** When an ordinary search finds its words in such channels too, its result ends with a line for the right hand to say so: which channel, nothing of what it holds. Only for that administrator in that same conversation, only on a hit, and not again within a day of its name being said there. For channels alone: a limited page, task or file that matches gets no such line.

**What is left behind.** The step keeps what it opened (`data.opened`). The answer stays in the conversation where they asked, for later turns there to read, and nothing carries it out (`tellOpened`): no search returns it, what was made from it (a summary, a correction that quotes it, a message that cites a passage of it) or any step of its run; a routine isn't given it or what was made from it, even one that reports to that conversation; no turn elsewhere, a routine's included, opens it by reading that conversation, and a coding session opened from there starts without it: a reply to it comes without the line that repeats its start. A message that cites a passage holds it in its own text, so it stays behind whole, and so does one that cites that message. What a person types or pastes from the answer by hand is their own message, like any other. What a later turn there says on its own from that answer, having opened nothing, is a message like any other.

A summary keeps its newest 200 source ids and a week's reads up to 500 messages, so its ids don't say all it was made from (`mayCoverMore`, the one rule also for what a run reads of the agents' DM, ADR 0053 §9). One that may cover more counts as made from every answer of the time it covers: a thread's, all of that thread until its end; a week's, the eight days before it was written.

**What it keeps.** The job that learns from a turn skips such a run, and later reads none of its answers nor a message that cites one. In the turn itself the right hand can still keep something with `remember` or in its notebook, and its instructions say to do so only when asked. What it keeps from that conversation is that person's alone, unless they tell it to keep it for the team, and later searches find it as any memory.

The code proves the person named the thing, not that they were asking about it: a channel called "sales" is named by a question about sales. The right hand then still has to choose to open it, and its instructions say not to unless asked.

The day's card (ADR 0137) was not inside `withOwnReach`, against the addendum above: an administrator's could count work stuck in a private channel they aren't in, and offer what an agent learned there. It is now. What waits on them keeps the inbox's own list.
