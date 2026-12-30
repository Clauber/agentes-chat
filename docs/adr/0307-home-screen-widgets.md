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
