# 0355. An iPhone's calls are the phone's own

- Status: Accepted
- Date: 2027-01-01
- Amends [0298](0298-calls.md) (an iPhone rang as a notification) and extends
  [0178](0178-iphone-push-straight-to-apple.md) and [0152](0152-android-push-straight-to-firebase.md) (its pushes)
- Code: `apps/mobile/modules/system-calls` (`CallDesk.swift`, and `CallKitSystem.swift` behind it),
  `plugins/with-system-calls.js`, `src/features/calls/system-call.ts` and `system-call-work.ts`; on the server,
  `push_devices.voip_token`, `deliverPush` in `packages/engine/src/push.ts` and `apnsRequest` in
  `packages/adapters/src/push-apns.ts`

## Context

On an iPhone a call rang as a notification: one short sound every five seconds, a banner that had to be unlocked,
Connecting while the app opened, and a ring answered elsewhere that stayed up. A phone call coming in cut ours short.
Earphones, a watch and a car knew nothing of it, and it left no trace in the list of calls.

Apple has a way for an app's calls to be the phone's (CallKit) and a push made for them (PushKit). It comes with rules
of its own. Every such push has to ring at once, or the system closes the app and in time sends it none. Only the system
opens the audio of such a call. And mainland China's App Store takes no app that uses it.

## Decision

1. **The system holds every call of the app.** It rings over the lock screen and wherever a phone call does, and is
   answered, declined, muted, put on hold and hung up from there. It stays in the Phone app's list, where a press calls
   back. What is done in the app is told to the system, and the other way round, once each.
2. **A ring is one push to the phone's system** (`voip`, to the device's `voip_token`, topic `<app id>.voip`), not one
   every five seconds. A push can't say that a ring is over, as each has to ring, so the phone asks the server for as
   long as it rings. The push relay passes it on. An older relay sends it as an ordinary push, which Apple refuses for
   that token. Where Apple refuses a ring for good, that same call rings as a notification at once, and so do the next
   ones until the phone gives its address again.
3. **The phone gives its address only once the person allowed the microphone**: behind the lock screen nobody can be
   asked. Until then, and in any build without this, a call rings as before.
4. **Swift answers first.** `CallDesk` takes the push and rings before any of the app's JavaScript runs, starts it with no
   window, and tells it what the person did meanwhile, in order. It has no screen and no CallKit in it, so its rules are
   tested on any system with Swift (`Tests/run.sh`).
5. **One ring, one call.** The system knows a ring by its notification's id. Heard by push and by the open app, in
   whichever order, it rings once; over already, or joined elsewhere, it stops as it begins.
6. **The audio is the system's to open.** The app sets the session before it answers and keeps the call's audio engine
   off until the system says the audio is open. Apple's doesn't always say so: after four seconds the call opens it alone.
7. **The Phone app's list gives back only the words it shows.** The phone keeps which conversation each of them was, for
   its last 200 calls, until that account signs out. Two people by the same name get different words.
8. **Off unless a build is told** (`SYSTEM_CALLS=1`), until it was tried on real phones. Never on a Mac, nor on a phone
   set to mainland China: there the app rings by itself.

## Consequences

- It needs a new iPhone build and a server from this one on. An older server doesn't know the new address and rings that
  phone by notification, as before.
- Only a real iPhone shows all of it. The Simulator has no phone's call screen, takes none of these pushes, and never
  says that the audio is open.
- A call ends when the phone's system says so, a second call included: the app is in one call at a time, and the one
  placed next ends the one before.
- The system takes a call only from an app in sight, and its calls' side hears that one is up to a second after the app
  does, which is when a call asked of Siri or pressed in the phone's list comes. On the Simulator it refused, as a wrong
  action, the first asking of 12 in 17 in a car and of 5 in 12 on the phone, and took each one asked again a moment
  later. The app asks again a tenth of a second after each refusal, for four seconds, and then calls without it.
- A call placed there with the app closed would wait twice: about a second for the system to take it, and as long again
  for the app's own code to start. That code starts meanwhile, once an asking had no answer for 0.3 seconds, and not
  before: it starts on the thread the next asking leaves by, and a refusal came back within that in 60 of 62.
- With CallKit in it a build can't be offered in mainland China's App Store.
