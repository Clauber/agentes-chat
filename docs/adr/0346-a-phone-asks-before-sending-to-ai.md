# 0346. A phone asks before sending to AI

- Status: Accepted
- Date: 2026-12-26
- Extends [0035](0035-mobile-app.md) (the phone app), [0298](0298-calls.md) (calls) and
  [0199](0199-a-files-conversation.md) (live files).
- Code: `packages/engine/src/ai-sharing.ts`, `apps/server/src/routes/app/ai-sharing-gate.ts`,
  `apps/mobile/src/features/ai-sharing/*`

## Context

The App Store asks an app to say clearly that personal data goes to third-party AI, and to get the person's permission
before it does (guideline 5.1.2(i)). An agent answers through a model of an AI company, so what a person sends where an
agent is goes to one: their words, their name and the conversation around them. The phone app never said it at the
moment it happens.

## Decision

1. **Once per account.** `users.ai_sharing` is null until the person chooses, then true or false, with the date of the
   yes in `ai_sharing_at`. `GET /me` carries it and `PUT /me/ai-sharing` saves it, so a second phone doesn't ask again.
   "Allow sending to AI" in the phone's Account takes the yes back or gives it.
2. **Asked before the first thing that goes to an agent, never before.** A conversation between people never asks. "Allow
   and send" saves the yes and only then sends: with no connection, or with a save that failed, nothing goes. "Not now"
   keeps the message in the conversation as "Not sent. AI isn't allowed yet.", with Review.
3. **The server refuses too.** 403 `ai.sharing`. The app asks early so nobody meets that refusal; whatever way of sending
   it forgot comes back through its transport (`onRefused`), which opens the same sheet and sends again after a yes.
4. **An installed app from before the question goes on as it was.** A build that carries the question says so with
   `X-Agentes-Sharing: 1` beside `X-Agentes-Client: mobile`, on every request, the watch's included, and only those are
   held. An older build never sends the header, so no update of the server can make it fail to send a message it can't
   explain. It ends as people update. An app that finds a server older than this one gets no `aiSharing` in `GET /me`
   and doesn't ask: there would be nowhere to keep the answer.
5. **Who is there is the engine's to know.** `sharingAsked()` marks such a request (`AsyncLocalStorage`), and
   `requireAiSharing` looks for an agent among the conversation's members at the moment of sending. A code session, and a
   message that names an agent from outside, count as one with an agent. A job that finishes a phone's request later
   (a recording transcribed after it was sent) carries the mark in its row.

### Every way out of the phone, and what holds it

| What the person sends | What holds it |
| --- | --- |
| A message, in a channel, a direct conversation or a thread; a resend; a forward; a GIF or a sticker | the engine, `postPersonMessage` |
| The first message as an agent's conversation is opened or the agent is made | the same: opening sends nothing |
| The queue that waits for a connection | the same, as each one goes out; the app then marks them and asks once |
| A comment on a task or on a file, a message in a code session | the same: they are messages |
| An edit | the engine, `editMessage` |
| A voice message | the engine as it arrives, and again as its words are posted (`voice_clips.sharing_asked`). Between people it asks nothing: without the yes no AI company turns it into words, only the server's own engine if it has one, and people hear it all the same |
| A file, a photo, something shared from another app | `IN_CHANNEL` and the form's own route: by who is in the conversation, always when it goes to the Drive |
| A live file opened to edit | its socket reads only; the bar over it says why, with Allow |
| A call | an agent's call isn't placed or answered, and nobody without a yes comes into one that has an agent. An agent asked into a call where somebody's phone asked and they said no yet is refused with `call.sharing_held`, in words |
| A task, a routine, an agent, a skill, a wiki page, an answer to an agent's question, a note on an approval, a mission | `HELD`, the gate's list of routes |
| The watch | the same header and refusals; it says to allow it on the iPhone |
| A notification's actions | none of them takes words: they open the app, or answer or decline a call |

`apps/server/test/ai-sharing-gate.test.ts` reads the API's own description and fails when a route that takes a person's
words is neither held nor listed with why it isn't. Those aren't: keys, sign-ins and settings, which no model reads; the
Vault; the name or the place of what is already there; something picked from a list. A plain Approve, a vote and a
reaction carry no words and pass.

## Consequences

- **What was written before stays in the history.** Agents read a conversation's earlier messages, and those of a person
  who said no, or who wrote from the web, are not filtered out of them. The same for a conversation of people an agent
  joins later. The switch says it: what was already sent doesn't come back.
- **What a server does by itself with what is stored is apart.** A busy channel's weekly summary and,
  where `EMBEDDINGS_*` is set, the search index read conversations of people alone too, whoever wrote and from wherever.
  The question is about what the person sends to agents, not about those.
- **The web and the desktop app don't ask.** The rule is the App Store's, about its apps. The same person's words from
  there go to agents as before, whatever they chose on the phone.
- Someone who switches it off in the middle of a call with an agent stays in it until they leave.
- A call between people alone sends nothing to AI and doesn't ask. A call answered from the lock screen with the app out
  of sight can't show the sheet: it is refused, and says why once the app is open.
- A new route that takes words needs its line, which the test asks for.

## Rejected

- Asking at sign-in. People would answer about something they haven't met, and those who only talk to people would be
  asked for nothing.
- Keeping the choice on the phone. It would ask again on each one, and the server could hold nothing.
- Holding by app version. A version says nothing about what a build can show, and a server's list of versions ages.
- Holding every client. The web and the older apps have no question to show, so their messages would fail with no way on.
- Naming the AI companies in the sheet. They depend on what each workspace connected; the link opens the page that is
  kept up to date.
