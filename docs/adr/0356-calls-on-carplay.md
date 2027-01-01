# 0356. CarPlay: whom to call, on the car's screen

- Status: Accepted
- Date: 2027-01-01
- Extends [0355](0355-an-iphones-calls-are-the-phones-own.md) (the calls) and [0035](0035-mobile-app.md) (the phone app)
- Code: in `apps/mobile`, `carplay/` (the car's screens), `call-intents/` (what Siri asks), `modules/car-link`,
  `src/features/car/`, `src/features/calls/siri.ts`, `plugins/with-carplay.js` and `with-call-intents.js`; on the server,
  `packages/engine/src/car-calls.ts` and `GET /api/app/car`

## Context

People want their agents at hand while they drive, and talking is the one way that is safe there. The app has calls
(ADR 0298), and since ADR 0355 the iPhone holds them as its own, so a car already shows one that rings. What it lacked
is a way to begin one.

Apple lets an app onto the car's screen by what it is for, one thing only, and gives each developer account the right to
it on request. Two fit: communication, for calls, and voice-based conversation, for talking to an assistant in the app
itself. The second would have needed a conversation of its own beside the calls, ends with the car's screen, and says
nothing of people. A communication app has to place its calls through the phone's system, and take the ones asked of Siri.

## Decision

1. **Two lists, and a tap calls.** Agents, under the calls going on in the person's channels; and people. From then on the
   call is the phone's own: the car shows it, with mute and hang up on its screen and on the wheel, and the list says with
   whom they are.
2. **The server says who is listed** (`GET /api/app/car`), in the person's language: only in workspaces with calls where
   they may read and write, nobody who blocked them, whoever they talked to last first, 24 of each. A line says who
   somebody is or what they do, never what a message says, which Apple forbids on that screen.
3. **The car's side is Swift and needs none of the app's JavaScript.** The system opens it with the phone locked in a
   pocket and the app closed. It reads the server by itself, with the session the app leaves in the keychain
   (`modules/car-link`), again every 15 seconds while it is in sight, and as a call of theirs ends.
4. **Nothing on it sends the person to the phone.** Signed out, no connection, a server too old for it, calls off or no
   microphone are each told as they are, in one line.
5. **Siri calls by name**: "Call Iris on agentes". Without an answer to that intent CarPlay doesn't list the app at all,
   whatever its entitlement. The app leaves the names of everyone they can call in the folder it shares with its
   extension, which finds who was meant, asks where there are two of them or where it isn't sure, and opens the app, which
   calls. The person turns it on in the app, as the phone asks for it once.
6. **With the phone in a pocket, the app isn't in front.** iOS says it is while the car shows it, and the open
   conversation would be marked read and its pushes hushed with nobody looking. The app goes by the phone's own window
   instead. Its timers go by the clock then, as the phone's screen, which they went by, is off.
7. **An app the car refused leaves.** CarPlay opens an app that ended in front of the driver (closed from the phone's
   list of apps, a crash, an update) again by itself, before it can take anything from it. That one's screen stays empty,
   however often it is opened, until it ends: nothing tells the app, and an iPhone has no call to have its scene made
   again. So where the car never answers what it is given to show, and there is no window on the phone and no call, the
   app ends itself behind the car's own icons, and the next press starts it.
8. **Off unless a build is told** (`CARPLAY=1`), which brings ADR 0355's calls with it: a build that carries the
   entitlement before Apple gave it can't be signed.

## Consequences

- The account's owner has to ask Apple for the entitlement, and App Review then tries the app in a car.
- `ios.yml` with `carplay` opens the screens on the Simulator's CarPlay with a made-up team, calls from there, hangs up,
  and closes the app in front of the driver. The Simulator has no Siri to talk to and shows no call on the car's screen,
  only its sign on the clock.
- Point 7 comes from that Simulator (iOS 26.5), where an app closed like that was empty for good in 3 of 3, and with the
  way out was there again at the first press in 10 of 11, and at the second in the other. A real car may do otherwise.
- Whether Siri calls with the phone locked is the system's to say: some developers report that it asks to unlock first.
  A tap on the list needs no unlocking.
- The names Siri is told go to Apple alone, once the person lets Siri use the app, and the phone forgets them as they
  sign out. The store's privacy answers stay as they are: an app says what it and its partners collect, and isn't
  [responsible for what Apple does](https://developer.apple.com/app-store/app-privacy-details/).
- Android Auto reads messages (ADR 0354) and has no calls yet: Google takes calling apps only in internal and closed
  tests ([distribution](https://developer.android.com/training/cars/distribute)).
