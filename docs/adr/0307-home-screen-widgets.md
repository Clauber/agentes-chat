# 0307. Dashboard widgets on the phone's Home Screen

- Status: Proposed
- Date: 2026-12-14
- Extends: ADR 0135 (dashboards and widgets), ADR 0210 (the iOS widget extension)

## Context

The widgets on My Home and on shared dashboards already have data, access rules and a refresh schedule. Seeing one
today means opening the app. A phone can display several widgets from the same app, even when the app is closed.
Someone else looking at the phone can see those too.

## Decision

1. A person chooses a widget from its detail screen, including on a board they can only read. The choice belongs to
   this phone, server, account and workspace. It neither changes the board nor starts an agent run. The same screen
   lets the person stop sharing the data with the Home Screen. The system controls placement and removal.
2. On iOS, reuse the WidgetKit extension and app group that ship the Live Activity. The person adds agentes.chat
   through the widget gallery. On iOS 17 and up, Edit Widget lets them choose a different card for each instance.
   On iOS 16 the static widget follows the most recent choice. On Android, ask the launcher to pin the chosen card
   and also support adding and configuring one from the widget picker.
3. The app gives the system only a compact, localized view of the chosen cards. Each has an opaque local identifier.
   A tap takes the person back to the widget in the app. The session, prompts, history and the rest of the dashboard
   stay out of the widget store. The native views work without a running JavaScript process.
4. Read through the signed-in app. Refresh the display when the app returns and as the data changes. With at least
   one choice in this workspace, register one Expo background task for the phone. Ask for at least 30 minutes between
   runs. On each wake, check the session and membership before reading only the widgets already on display. Discard
   results if a newer reading, a withdrawal or a workspace change came first. Show the time of the data on the card.
5. On a change of server, account or workspace, withdraw the previous cards. Signing out, losing access, deleting
   the widget or withdrawing a choice clears its data. A configured widget whose choice is gone must never silently
   show another card.

## Consequences

Both platforms need a native build. The system decides when to wake the app and when to redraw the widget.
If background work is unavailable or the phone is offline, a card can show the last data it received until the
app next checks access. No extra credentials, server endpoints, agent budget or push registrations are needed.

## Addendum (2026-12-30): a widget stays on the Home Screen

People found their widget back at its empty state again and again. Several things emptied it:

- The system woke the app with the screen locked. The Keychain gave no session, the app read that as a sign-out, and
  a sign-out clears the choices.
- Going to another workspace, account or server withdrew the cards of the one left behind (decision 5).
- Any 403 or 404 dropped a choice for good, one from a proxy while the server restarts too.
- iOS asks for a default card once and keeps it for later placements, so a widget placed again showed one that was
  gone.

What changes:

- **No answer is not a sign-out.** Only the server's own refusal of the session is one (ADR 0035 §3).
- **Every chosen card stays on display** (replaces the first sentence of decision 5), whichever workspace, account or
  server the app is on. The person put it on their Home Screen, and where they go inside the app says nothing about it.
- **Each card is read with its own account's session** (amends decision 4): in the workspace on screen as its data
  changes, for the others as the app comes back to the front, and for all of them on a system wake. The session and the
  membership are still checked before a widget is read, and a newer reading or a withdrawal still wins.
- **Hidden, or gone.** A session that ended, an account being deleted, a suspended workspace or one the person is no
  longer in hides the card and keeps the choice: it comes back by itself. Signing out, another person signing in at that
  place, a widget that was deleted or that they may no longer read, and "Stop showing the data" drop the choice with
  its data. An answer that isn't the server's own (no network, a proxy's page) changes nothing.
- **The local identifier is made from what it names** (amends decision 3): a hash of the server, account, workspace and
  widget, still opaque outside the app. The same widget chosen again fills the placement that went empty. Identifiers
  from before were random: they stay for as long as their choice does, and an iOS placement left with one that is gone
  shows the latest card, as its own can't come back.
- **An iOS placement has no default.** Until the person picks a card in Edit Widget it shows the latest one they
  allowed. A placement whose picked card is gone still never shows another one, and an empty one looks again by itself
  every half hour or so.
- **A tap goes to the widget's own workspace, account or server**, asking first about anything not saved on screen.

## Addendum (2026-12-30): with no card on it, the person's agents

A placement with no card asked the person to open a widget in the app and add it: an errand, in the place they look at
most. It shows their agents instead.

- **What it says** covers every workspace of the account the app is on, and only what that person may read, as the
  Dynamic Island does (ADR 0210): first who waits on them, then who is at work and at what, then who is paused and until
  when, and that all is quiet when it is. "Finished" is said only of work that ended well, not of a stop or a failure.
  A tap opens that conversation, the inbox or Agentes.
- **It asks for no permission of its own.** Whoever sees the phone's Home Screen reads the agents' names and a line of
  what they do, which the Dynamic Island and the Lock Screen already say. A dashboard's data still takes "Allow this
  widget". The iPhone hides both while it is locked, where the person asked it to.
- **The widget reads it by itself.** It matters most with the app closed, when no JavaScript runs, and iOS wakes an app
  too rarely to keep a line about now true. The iPhone's extension (`widgets/HomeTeam.swift`) and Android's provider
  (`HomeTeam.kt`) ask `GET /api/app/home-widget/team` as the system gives them a turn: each quarter or half hour, at
  every push from an agent and when the person leaves the app. Nothing here saves readings: iOS puts off by itself what
  passes a widget's few dozen a day, and Android allows dozens in ten minutes. Both do what is asked for later when it
  suits them, so every push has it read at once, on Android by an expedited job, which runs with the phone asleep too.
- **With a key of its own.** The session still never leaves the app (decision 3). The app asks for this key with it
  (`POST /api/app/home-widget/key`). It opens that one answer and nothing else, nothing is stored for it, and it ends
  with the session it was made of: a sign-out, a new password, a phone taken off the person's devices. This replaces
  "No extra credentials, server endpoints" in the consequences above. Signing out on the phone clears what the widget
  kept, too. Signing out of another account, or opening one on a server without this, leaves it as it was.
- **The server words it and draws it.** The answer is the day ahead: moments, each with its two lines, its picture at
  the placement's size and the time it starts. Offline, the phone goes through them by its own clock, so what was
  going on ages in its own words instead of standing as if it were now. What it says and how it looks change with the
  server, with no new app.
- **The picture is the app's icon, with their own agents.** Under the sky of the hour there, whoever works or waits on
  the person looks over the widget's lower edge, and the others rest low at the sides, so their team is there when all
  is quiet too. Nothing moves: a Home Screen is looked at all day. Only agents they can talk to are drawn, and one that
  asked them something or works for them through another agent.
- **A picture travels once.** It is sent as one pixel for each drawn pixel, for the phone to enlarge, and named by what
  is in it. The phone says which ones it has, and those are left out.
- **By day it comes by night as well, for an iPhone** (`night=1`). A clear or tinted Home Screen puts its glass in the
  place of a widget's ground and draws the rest in one colour, each thing as solid as it is light. A night sky lets the
  glass through and leaves the agents and the words standing. A daytime one would be a white sheet over them.
- **Until there is an answer** (signed out, a server from before this, the gallery) it shows a still picture with agents
  of nobody's, made by `packages/engine/scripts/home-team-still.ts`.
- **A card wins where one was chosen.** Edit Widget and Android's picker offer "Your team" ahead of the cards, for
  whoever wants the agents beside one or in its place. A placement whose card is gone goes to the agents, never to
  another card.
- **On the iPhone a placement starts on "Automatic"**, a choice with a name where Edit Widget had an empty one: the
  latest widget they allowed or, with none, the agents. WidgetKit asks for the default once and stores it in every later
  placement, so it never names a card.
