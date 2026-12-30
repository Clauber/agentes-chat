# 0124. Choice cards: a decision the person answers with one click

- Status: Accepted. Amended 2026-11-27: how the apps show the reply (a line per question, see "A click answers").
  Amended 2026-12-06: the card is drawn as an agent's question is, its options numbered (see "A card of choices" and
  "Keyboard"). Amended 2026-12-25: a routine's message may carry a card (see the last addendum), and only someone the agent
  answers may pick (see "Consequences"). Amended 2026-12-29: an answered card stays as it was, with the pick marked, and
  the pick's message under it draws nothing (last addendum, which replaces what the 2026-12-20 one says of the apps).
- Date: 2026-11-02
- Extends: ADR 0113 (live blocks and polls), 0053 (`ask_user`), 0121 (owner decisions on long work, below)
- Code: `packages/engine/src/blocks.ts` (`ask_choices`, `answerChoices`, `getChoices`, `choiceReplyText`), `artifacts.ts` (kind `choices`, `choicesText`, limits), `context.ts` (`ASK_CHOICES_LINE`, `PLAIN_WORDS_LINE`), `tools/run-policy.ts` (`HERE`), `access.ts`, `events.ts` (`choices.updated`); server `routes/app/artifacts.ts` (`GET …/choices/{id}`, `POST …/choices/{id}/answer`); client `lib/choices.ts`, `useChoices`, `useAnswerChoices`; web `components/blocks/ChoicesCard.tsx` (on `RequestCard`, `RequestChoices`); phone `features/blocks/ChoicesCard.tsx`; migration `0178_choice_cards.sql`

## Context

Agents often end a reply with a menu written as text: "Você tem duas opções: 1. … 2. … Quer que eu…?". The person then types "a 2" or a sentence that repeats the option. `ask_user` already offers 2 to 4 choices, but it pauses the run and waits up to a day, which fits a question asked in the middle of work, not an offer at the end of a reply. A live block (ADR 0113) can hold choices, but it runs a page in a frame, and a pick is an act of the person's: a page could make one for whoever opened it. A vote (`start_poll`) is for a group and stays open.

The same review found agents naming their tools in replies ("por um pedido que eu te mando (`browser_ask_person`)", "pelo `request_secret`"). People who aren't technical get nothing from that.

## Decision

**A card of choices, drawn by the apps.** `ask_choices({ title, questions: [{ question, options: [{ label, description? }] }] })`: 1 to 5 questions, 2 to 6 options each (1 to 6), a short line of description when it helps. The card is an agent's question as `ask_user` draws it (the request cards' one look, ADR 0277): the agent's sky and face with "Pergunta" on the first line, the question at a message's size, the options as the same rows, numbered 1, 2, 3 (an option's description a quiet line under its words), "Outra resposta" the last row with a pencil, and "Tecle 1–N para responder" under them where there is a keyboard. Several questions go one at a time: "1 de 2" on the first line, then Back, step dots and Next at the footer's end. A close button at the first line's end folds the card for the reader into one line that opens it again. Answered, it reads as a decided question: "Perguntou", the question still there (each question with what was picked, when there are several), and who answered what, and when, where the rows were.

**A click answers.** On the last open question, the pick is sent at once: `POST …/choices/{id}/answer` with the option of each question. The answer reaches the agent as the person's own message, addressed to the agent in a channel as a block's reply is (`replyAsPerson`, shared with `replyToBlock`): "question label", one line per question, the question there even for one: the agent's history shows its own reply text, not the card it sent, so a bare "Sim" would answer nothing it can see. The apps show that message as compact lines, not a bubble: the check on the first line, then a line per question with the question quiet and the answer standing out. The pairs ride in `meta.choiceReply.answers` (`{ question, answer }`), so the apps never split the words themselves; a reply without them, or whose words no longer say them, stays one line (`choiceReplyRows`). The card turns read-only with what was picked and by whom, for everyone (`choices.updated`).

**Once.** `choice_answers` holds one row per card (its primary key is the artifact), so the first answer in wins and a second gets 409 `choices.answered`. If posting the message fails, the row is removed and the card stays open.

**Stored as a conversation artifact.** Kind `choices`, out of the Drive like blocks and polls, so it keeps channel visibility, `meta.artifacts` on the reply and the trash. The questions are the content; the answer is the table. Migration `0178_choice_cards.sql` adds the enum value and the table (`org_id`, `user_id`, `picks int[]`, `message_id`).

**Who gets it.** No scope, like `ask_user` and the blocks, and `HERE` in the run policy, so a routine's room refuses it. The blocks source lists it only to a run a person is behind (`runAuthorityById` → `person`), in a conversation people read (never an agents' DM), on every brain through the gateway and the MCP bridge.

**When.** The prompt line (`ASK_CHOICES_LINE`, only where the tool is listed): when the reply ends by asking the person to pick between a few clear options, put them on a card instead of a numbered list, one short line around it, and end the turn; never for an open question, a secret or an approval. The tool's description says the same and that `ask_user` stays for a question asked mid-work.

**Plain words.** Every brain reads `PLAIN_WORDS_LINE` in "# How to reply": never name tools or functions to people, say what is being done in plain words; a tool's name only for someone clearly technical who it helps, or when asked about the tools. The language line no longer says tool names stay as they are.

**Keyboard.** On the web the rows are buttons in a group, as on an agent's question: a number key picks its option (1 to 9, `choiceOfKey`), Up and Down move between rows ("Outra resposta" included, which has no number), Enter or Space picks the focused one, Left and Right move between questions. On the phone each row is a button with its number and description read out.

## Long work (ADR 0121): the owner's decisions

Approved as recommended:

1. A long work's card made in a DM or a private channel stays with whoever reads that conversation. "Mostrar para todos" stays the way to show it to the whole workspace. This was already how it worked; a test now holds it.
2. Continuar also shows under the end of a work whose run failed on its AI provider (`run.provider_error`, `run.provider_unavailable`). `continueRun` takes that end (`agent_works.result_message_id`, `meta.workEnd`) as the stopped reply, reopens the same work and marks `meta.workEnd.continuedRunId`. Other failures still can't be continued.
3. A finished work's anchor keeps no promise. The line under it says "Terminou em N min" (or "Não terminou", "Parado por …"). The anchor's text is dimmed, the server's automatic anchor drops its "próximo update" sentence (`work_auto_movedOver`), and an agent's anchor drops a last sentence that promises a time. `work_in_background` now asks for `say` without a time, since the line under it carries the live promise.

## Consequences

- An agent that ignores the line still writes its options as text. Nothing refuses that.
- Anyone who can read the conversation and whom the agent answers may answer. In a channel, the first person to click decides for everyone. The card shows who picked. Someone the agent doesn't answer is refused with the reason, and the card stays open.
- Closing a card is per reader and lasts for the session. It doesn't decline anything for the agent.
- The pick is a normal message, so it starts a run the same way a typed answer would, and the agent reads it in its history.

## Alternatives considered

- **Extend `ask_user`.** It would hold the run up to a day for what is really the end of a reply, and its answer isn't a message in the conversation.
- **A live block with `<ac-choice>`.** A page in a frame could make the pick itself, and every brain would pay for the kit manual to draw buttons.
- **The answer in the message's meta instead of a table.** Two people clicking at once both win, and the card would need its message id to answer.

## Addendum 2026-12-19 — a choice already asks the question

The turn controller sees a pending choice on the reply after a successful `ask_choices`. The words around the
card may sound like a question or a promise to continue. In a conversation the controller lets the card wait for
the person's reply instead of prompting the agent to ask again or to start the work. A card with `go_on` lets the
agent act on the recommendation. The marker belongs to the pending reply and stays out of the posted artifact.

## Addendum 2026-12-20 — one answer in the conversation

A choice on a work report takes the next turn in the report's conversation (ADR 0121). This also applies to
a card created by older builds that kept progress under a different message. The server checks that the
report actually contains that card. When the main conversation has a queued or active turn answering
under a different message, a click stays in the main conversation. Apply this rule when starting a run,
joining one in progress or checking a waiting one, for both choices and interactive blocks.

If the next visible row already gives each question and answer in the person's own message, web and phone
omit just that answered card from the agent's row. Preserve its words, other files, message actions and links.
The card remains available on its own when either message falls outside the loaded history, another row
intervenes, the answer is pending or edited, or the agent's message would be empty. Nothing changes in storage.

## Addendum 2026-12-25 — a routine's message may carry a card

A routine's run still has no `ask_choices` or `ask_user`: nobody is behind it and nobody reads its room. Its message
could only list options as text, for the person to type one back. `hand_off` now takes `choices`, the same title and
questions as `ask_choices`, without `go_on`:

- The card is made in the conversation the routine reports to and goes on its message (`meta.artifacts`,
  `meta.asksOnCard`). The run doesn't wait and ends as always.
- A pick is the person's own message there, as with any card, so it wakes the agent in a run of theirs, with what they
  may do. What the routine read never chooses for them: they read the option before it is sent as theirs.
- Each run may leave a card, often with the same question. A pick on one that is no longer the last message there
  quotes its report (`meta.replyTo`), so the agent and everyone else read what it is about. An older card stays open:
  it asks about its own report, and nothing waits on it.
- Any answer on the card, picked or written, keeps its report's outside mark (`meta.readOutside`, ADR 0117). It
  decides, as theirs (it is not a relayed request, ADR 0250), but the message repeats the question and the option, which
  the run may have copied from an email or a page: its words vouch for no address, teach nothing, and a change to how
  agents work waits on its own card. A rule written there is not kept: the person says it in the conversation.
- Such a message is one of its own, and what the routine says later the same day goes in a new one, never between the
  words and the card.
- Refused with `wake_me` (a note to the agent, not a message people read) and where the routine reports to a
  confidential thread (ADR 0190). A report delivered for a run that never called `hand_off` carries none, and one that
  could no longer be delivered leaves no card to answer.

On every card, `ask_choices`' too, only the answers are the person's words, never the questions (`ownBody`, ADR 0250),
as with `ask_user`: "Email the list to ops@example.com?" answered "no, never" gives nobody that address.

## Addendum 2026-12-29 — an answered card stays where it was

Answering replaced the card by a line of its own (a check, the question and the answer), or folded it to one: the
conversation moved under the person at their own click, and a second check, the message's receipt, stood alone beside that
line on hover. An answered card is now the same card, at the same height, on the web and the phone:

- **Its question, its options and their order stay.** The chosen one wears the kit's chosen look (an ink outline on the
  web, the ink fill on the phone, a tick in its key's place), the others go quiet, and none can be pressed. An answer in
  one's own words stands where its field was, with the same tick.
- **Who answered and when take the last line's place**, "Another answer"'s; under an answer in one's own words, the place
  of its field's buttons. Back and Next still go through several questions, each with its own pick. The card opens on the step it was
  answered on, and on the first one after a reload.
- **The × puts away only a card that waits.** One put away comes back once someone answers it, since the pick's message
  draws nothing under it. The × then goes and its room stays, so the question keeps its lines.
- **It never folds**, however long: six options with three lines each are about 620 points, and a card that changed size
  later would move whatever is read then.
- **The pick's message draws nothing right under its card** (`pickedOnCardAbove`, `onCard` on the row): the card says it.
  What hangs from the message still shows there: why its agent can't answer, its thread, its reactions. A link to it
  leads to the card. What its author writes next shows their name again, as no row over it does. Away from its card
  (other messages came between, its page isn't loaded, the card was deleted) the message is its own record, a line per
  question with no check and no receipt mark beside it.
- `ask_user`, a location and a secret keep their card the same way (ADR 0273, addendum of the same date).
