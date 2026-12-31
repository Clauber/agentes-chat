# 0349. A card that only offers a step stands under the reply that speaks of it

- Status: Accepted
- Date: 2026-12-28
- Extends [0005](0005-postgres-outbox.md) (the outbox), [0091](0091-gifs-and-stickers.md) (a message that is a silent
  part of the reply above it) and [0137](0137-the-teams-right-hand.md) (the right hand's cards).
- Code: `packages/engine/src/offer-cards.ts`, `packages/engine/src/held-offers.ts`; the callers of `postOffer`

## Context

An agent's tools post cards while it works. On some the run waits (an approval, a question, a secret, a screen it needs
a person on). The others only offer a step (a screen to open, an app to connect, a change or an agent to accept, an
event to confirm): the run goes on and writes its reply after. Posted at the call, those stood above the reply that
speaks of them, and one with no line of its own was a button alone under the person's question.

## Decision

1. **A card the run waits on is posted where the run stops** (`postPauseCards`): at once, or, for a turn on a computer,
   with the words it ends on ([0032](0032-agent-engine-brains.md) §3, amended 2026-12-29).
2. **A card that only offers a step is held on the server and posted with the run's next reply**, in the reply's own
   transaction, right after it and in the order offered. Every app and every outside chat shows it in place with no
   change of its own, and no message moves on screen. A reply is a message of the run where people read it, the one it
   posts on the way included, never the line it says before slow work (`say_now`).
3. **It is a silent part of that reply** (`meta.mediaAfter`, as a sticker after a reply): it counts as unread for nobody,
   notifies nobody and is never a conversation's last line. An outside chat still gets it, after the reply.
4. **Held at most 60 seconds.** A run may work for minutes after the card: past that the card is posted by itself, as
   news. The reply mostly comes seconds after the call, so few cards get there.
5. **None is lost.** A held card is an outbox job due in 60 seconds, and the reply takes the job with it. A run that ends
   or waits with no reply (failed, stopped, passed, parked) makes its cards due then. A card offered before a question
   stands above it: what waits on the person is the newest thing there. A turn on a computer that stops to ask posts its
   words when it ends, so its cards wait for them: the words, these cards and the question go up together, or, when the
   question went up without waiting any longer, the words and these cards go before it. A reply placed before a message
   already there (a turn stopped to read another message) is dated early enough for its cards to fit too.
6. **An agent asked by another one** posts its card where the person asked. The agent that asked says so and ends its
   run, and a new run of it passes the answer on: the card is held for the consultation, not for a run, and goes under
   the reply of whichever run reads that answer. The 60 seconds hold, counted from the card. With nobody to pass the
   answer on (a heads-up, a routine's report, a result already posted there) it doesn't wait. It counts among the cards
   of the turn that offered it.
7. **The tool's answer says where the card will stand**, so the agent's words about it are true.
8. **What follows a card runs once it is there**: its row in the inbox, the older cards it replaces, the right hand's
   look at it.
9. A card that opens a screen, with no line of its own, is its button alone only under a reply. Standing by itself the
   screen's name leads it.

## Alternatives

- Dating the reply before the card: the card, already on screen, would move down.
- Drawing the cards inside the reply (`meta.cards`): older phone apps and outside chats would show none.
- Reordering in the apps: each one, and the older ones, would need the rule.
