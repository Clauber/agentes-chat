# 0354. Android Auto: a message is read aloud and answered by voice

- Status: Accepted
- Date: 2026-12-31
- Extends [0071](0071-push-everywhere.md) (pushes) and [0035](0035-mobile-app.md) (the phone app)
- Code: `packages/engine/src/spoken.ts` (a message as a voice says it), `car-push.ts` (what a car needs of a push),
  `car.ts` (what was heard there), `apps/server/src/routes/app/car.ts`; in `apps/mobile`:
  `modules/push-faces/…/CarNotices.kt`, `plugins/with-android-auto.js`, `src/features/car/`

## Context

People leave agents at work and get in the car. Nobody can read or type there, and Android Auto holds apps to that: it
reads a messaging app's notifications aloud and takes the answer by voice, with no screen of the app's. Two more kinds of
app come close and are closed for now: messages with a screen of the app's own, and calls, are in beta, which Google
takes in internal and closed tests only
([calling](https://developer.android.com/training/cars/communication/calling),
[distribution](https://developer.android.com/training/cars/distribute)).

Our notifications were already conversations with a face (ADR 0071), yet the car stayed silent about them: AndroidX, which
it reads them with, found the name of the style they had before, and nothing on them could answer or mark as read.

## Decision

1. **The phone's notification of a message is what the car reads**: a direct message, a mention, an agent's answer or
   question. It carries a reply and a mark as read that show nothing. Both are invisible on the phone, whose shade stays
   as it was. A request that has to be seen or decided (an approval, a password) is never answered from the car: a word
   misheard must not approve anything.
2. **The push brings the message whole, as it is said** (`spoken`, 1,200 bytes at most): no Markdown, address, code or
   emoji, a table or a file told in one sentence, some 45 seconds of speech. It shows only while the phone is in a car,
   which Android Auto itself tells the phone's apps; a lock screen goes on with one line.
   Only an app from `ANDROID_READS_ALOUD_SINCE` on (`car-push.ts`) is sent it: the first Android version
   (`apps/mobile/versions.json`) that reads it, set in the server released with it or later. At most the first 5,000
   characters of what was written are read to find those words.
3. **In a car, a conversation is one notification with what was said there and not heard yet**, in the order it was said.
   Elsewhere each push is one of its own, as before. What comes together at a tunnel's end goes up one after the other,
   so each finds the one before.
4. **The agent knows it is heard.** An answer given in the car is an ordinary message through the chat's own route, marked
   `aloud` (`meta.aloud`). The turn that answers it asks for one to three short sentences and leaves what has to be read
   in the chat. The phone wrote those words down, so a name or a number may be misheard: the agent matches names to the
   people there, and says back what it understood before anything that can't be undone. The conversation is the one the
   person has on every other screen.
5. **The answer is sent by the app's own code, with no screen opened, and is never lost.** From Android 12 on it goes in a
   job that starts at once, since Android stops a service a few seconds after the app leaves the screen; before, in a
   service, and in a plain job where Android refuses that one. With no network the job waits for it. Where the server
   can't be reached within 45 seconds, a notification says so and the app sends the answer when it next opens there.
6. **Heard, a conversation is read that far and no farther** (`POST /api/app/car/heard`). A phone hears of an agent's
   first answer alone until it is read (ADR 0071), so what the agent wrote after it is pushed then, and the conversation
   is read once that is heard too.
7. **Whoever asked from the car hears what comes of it.** For half an hour after somebody speaks from the car in a
   conversation, every answer of an agent there is a push of its own, sent at once. Elsewhere several unread answers are
   one push, and one waits 45 seconds for a person who has the app open. In that half hour what no words answer is said
   too: that the agent needs an approval or something else that waits in the chat, or that it couldn't answer.
8. **On by default.** Google Play then also reviews a release as a car app, from open testing on. `ANDROID_AUTO=0` builds
   one that Android Auto ignores.

## Consequences

- It needs a new Android build and a server from this one on. An older app shows what it showed; with an older server the
  car reads the push's one line, and marking as read reads the whole conversation.
- Android Auto shows no icon of ours and no list of agents: one can answer what comes, not begin.
- Google asks of these apps that messages go between people, and not be an app's own notices. Agents are colleagues in
  the same conversations as people here, and what isn't somebody's words stays out of the car. Whether that satisfies
  the review is Google's to say.
- Android Auto's own screen runs only on a phone signed in to Google Play. What it reads of a notification is checked on
  an emulator by an app that reads notifications by Google's documented rules. A release is tried in a car, or with
  Google's head unit on a computer, before it goes out.
