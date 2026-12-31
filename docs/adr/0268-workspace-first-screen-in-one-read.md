# 0268. A workspace's first screen in one read, and a return that reads only what shows

- Status: Accepted
- Date: 2026-11-28
- Code: server `apps/server/src/routes/app/boot.ts` (`GET …/boot`, `BOOT_PARTS`), `http/compress.ts` (`compressJson`),
  `client-vitals.ts` (`startup`); engine `blocks.ts` (`messageCards`: files and approvals), `approvals.ts`
  (`listApprovals`'s `ids`); client `api/queries.ts` (`readBoot`, `useBoot`, `unlessBooting`, `seedBoot`,
  `catchUpWorkspace`, `keptLive`, `messagesQuery`, `conversationKept`, `seedCards`, `notifyOncePerFrame`), phone
  `providers/query.ts`; tests `apps/server/test/boot.test.ts`, `compress.test.ts`, `message-cards.test.ts`,
  `packages/client/test/boot.test.ts`, `freshness.test.ts`, `snapshot.test.ts`; read ahead:
  `packages/client/src/api/read-ahead.ts`, `readNews` in `api/queries.ts`, phone `app/(app)/_layout.tsx`, test
  `packages/client/test/read-ahead.test.ts`; web: `apps/web/src/realtime/catch-up.ts` (`createCatchUp`), test
  `apps/web/test/web-catch-up.test.tsx`

## Context

The phone opened a workspace with one request per list its first screen shows (channels, DMs, agents, people,
roles, presence, work going on, approvals, the inbox's count, threads, computers, the sidebar view), each with its own
round trip, and every one of them again on mounting when the saved copy of the workspace (`snapshot.ts`) was older
than its 30 s. Back in front after more than 10 s, the socket's catch-up marked everything cached and read again all
that was mounted: a phone keeps every screen under the one on top and every tab it opened, so 20 to 40 requests at
each return. A conversation read again its whole latest page (100 messages with their meta) however little had
changed, then one request per picture's details and per approval card. And no JSON answer was compressed.

## Decision

1. **`GET /api/app/organizations/{orgId}/boot`** answers the first screen's lists in one round trip: each part (`?parts=`
   picks some) is read in-process through the route that answers it alone, so its body, its checks and its errors are
   that route's, and the session is read once and kept (`sessionOf`). A part that failed carries its status; the app
   reads it on its own. The routes stay: they refresh each list from then on.
2. **The apps seed the lists' own keys** from it (`seedBoot`, the same unwrapping as each list's read), started while
   the signed-in layout draws (`useBoot`), before the screens mount; while it is on its way a list kept from before
   doesn't read again on mounting (`refetchOnMount: unlessBooting`). An older server answers 404 and each list reads
   as before.
3. **A return reads what shows** (`catchUpWorkspace`): everything is marked (`refetchType: "none"`) and reads when it
   shows next; the shared lists come in one boot read, and `me`, the open conversations and the inbox and thread lists
   read now.
4. **A conversation kept current reads only what is new**: its page, read whole while a screen kept it open and
   marked by nothing since (`keptLive`), asks `after` its newest message less a minute and adds what comes; a saved copy,
   a conversation closed in between, a long time away or more than a page read whole. Edits and deletions reach a live
   list through its events; nothing records when a stored message last changed, so only a live list may skip them.
5. **A page brings what its rows wait for**: `include=cards` also carries the details of the files the messages attach
   (the newest 40, as `GET …/artifacts/{id}` gives each) and the approvals their cards ask for (as
   `GET …/approvals/{id}`), which the apps keep under those reads' keys.
6. **JSON answers of `/api/app` are gzipped** for a client that takes it, from 1 KiB (`compressJson`); streams, other
   types, `no-transform` and encoded answers pass as they are.
7. **Speed reports may carry an app's start, step by step** (`startup`, with its build), summed up per platform, build
   and cold or warm start and written to the log once a minute; the usage report and the operator's vitals don't change.

## Consequences

- A cold start with a saved copy asks for the lists once (one request) instead of a dozen; a return after a while
  asks for about six things instead of 20 to 40; a picture-heavy conversation asks for its page alone.
- A screen kept mounted under another and not refreshed by its own events shows what it had until it shows again;
  screens that must be current when they come back on top read on focus themselves.
- A message changed in a conversation no screen kept open is read with the whole page when it opens, as before.

## Addendum (2026-12-23): the phone reads what came before the tap

- The phone loaded five conversations once, as the workspace opened. Something said after that in any of them left its
  copy without the newest words, and a tap on its row slid in an empty page whose words came all at once, in the middle
  of the slide. A pointer rests on a row before it clicks, which is when the web reads; a finger doesn't.
- **The likeliest conversations stay ready** (`useReadAhead`): the twelve unread or latest ones. When a row names a
  message its copy lacks, that conversation is read in an idle moment, with no list under the finger and no screen
  sliding. Lines said in a row are one read, two reads go at once, and one conversation is read at most every eight
  seconds, however much is said in it.
- **It reads only what is new** (`readNews`), as an open conversation does on a return: the messages `after` its newest
  one less a minute, added to the page kept here. That page stays marked, because an edit or a reaction on a message it
  already had isn't among them: the opening shows it at once and reads it whole behind. A conversation with nothing kept,
  or with more news than a page holds, is read whole. A copy on the device comes first and costs no read.
- Its words are parsed ahead too, for the first five, so the tap finds them drawn.

## Amendment (2026-12-23): a list with nothing kept waits for the read too

On a first visit nothing is kept, so every list was asked for on its own while the boot read brought it. Such a list's
read now is its part of the boot read on its way (`bootFirst`), and it asks for itself only when that part, or the
whole read, failed, or when the read left over three seconds ago: a server that doesn't answer is asked again the moment
the person asks. A list that is read again because something changed asks at once, as before. The boot read leaves
after what the page opening in the same turn asks for, so a conversation's messages go first.

## Amendment (2026-12-24): the phone's launch asks for the agents, the people and the sidebar view once

- The phone draws a launch from the lists it saved and, once the app is in view, reads again everything that came from
  there (`revalidateRestored`). The boot read writes its lists into the cache, which that rule took for a change made by
  the app, so every list it brought was asked for a second time, just as the person began to scroll or tap. The boot
  read now says which lists it brought, and those aren't asked for again.
- The channels and the DMs still are. Nothing is read again as the socket first opens, so a message said between the
  boot read's answer and that moment is in neither, and its conversation's row would show the message before it, with
  one unread less, until the next one.
- The app is often in view before the boot read lands, on a slow network above all. Its lists wait for it then, and are
  asked for one by one only when it left over three seconds ago or didn't bring them, as those with nothing kept.

## Amendment (2026-12-24): the phone's other tabs open on what they showed last

- The saved copy held the conversations alone. With a slow network the inbox and the Drive were a skeleton until the
  server answered, with none they stayed one, and a row of the conversations said its last message before it turned into
  a request that waits for the person's ok.
- The phone keeps the first page of the inbox, with what waits for the person, and of the Drive's top level, with the
  previews of its eight newest files (`SnapshotStorage.tabs`). Each has a key of its own, as each conversation has, read
  as its tab is drawn and never with the lists a launch draws first (`hydrateTab`). The home reads the inbox's right
  after its first frame, still under the opening, for the rows that ask for something.
- Of the requests, the phone keeps those that wait and, of the decided ones, those a kept conversation shows or names
  in a card (the right hand's), so its cards open as they ended. A tool's answer is never kept, nor a request or a
  preview over 12,000 characters. The list of decided requests therefore waits for the server's, and a card never says
  that one was decided because the phone has no copy of it. What agents are doing now isn't kept: it would be told
  after it ended.
- A list whose last read failed is kept as it was before, so one launch after another with no network shows the same.
  Everything is as old as when the server gave it, however often it is written, and goes after a week. It goes at once
  when the server refuses it (signed out, not allowed, gone), when the person leaves the workspace, and when they sign
  out of that account, open or not at that moment.
- The web keeps none of it.

## Amendment (2026-12-24): what an event writes isn't a read

- An event changes a list where it is kept, and the library takes any write for a good read. The list then passed for
  just read, and one whose read had given up no longer said so: nothing asked for it again once there was a network.
  Such a write now leaves the list as old as it was, still failed and still to be read again (`writeInto`), and so does
  putting a list back when the server refuses a change. What a tap changes passes for read only until the server answers
  it, so a screen opened meanwhile doesn't ask for a list still without it.
- A notice heard while the inbox is being read is written once more over the answer, unless the answer has it newer:
  that read may have left before it, and its answer took the notice off the screen until the next one. Reading,
  finishing or putting off a notice leaves its time as it was, so those three are compared as well.
- A socket that opens at last after dials that failed catches up as on a return. With the server down at launch, the
  screens' own reads gave up with it, and nothing else asked for them again.

## Amendment (2026-12-26): the web catches up in order

Every restart of the server ends everyone's socket, and each browser tab, hidden ones too, then read again all it had on
screen in one moment, ahead of whatever the person opened. A tab's panels are in sight all along, so they can't wait to
be shown again as the phone's screens do. The web still reads every query on screen, each by its own rules and not
through the boot read; only when, and how many at once, changes (`createCatchUp`):

1. **First**, six at a time: the open conversation (its messages, members, follow-ups, thread lines and cards; its news
   wait for its reads under way, so none is left for later, when a second gap may fall), what may wait on the person
   (the inbox, missions to decide, asks to talk, an agent asking for help on its screen, requests to join, a live call,
   the open task's comments, a computer being set up), the sidebar's lists and `me`.
2. **The rest** from a random moment 5 to 30 seconds later, three at a time. A read out for three seconds gives its place
   to the next one. Within a minute of the tab being shown, or of its network coming back, there is no such wait: few
   tabs share that moment.
3. At its turn a query still on screen is read whatever its mark says, because an event's change clears the mark without
   a read; one no longer on screen stays marked, whatever events change, until it shows and reads. One asked for since
   the catch-up began and answered isn't read again. A new gap starts over. What a change of the person's writes or
   stops while it is on its way is read once that change is over, and whole: refused, it puts back what was there, which
   may be older than the gap.
4. After a short gap only what is on screen is marked, and not the conversation's page of a tab in sight, which asks
   only for what is new (`keptLive`). An edit, a reaction or a deletion further up made during a short gap stays unseen
   until that page is read whole. After a long gap everything is marked, and stays so until it is read.
5. **A hidden tab** marks (its conversation's page too, or messages heard until it shows would hide the hole the gap
   left before them), and reads only the lists its title and the app's badge count (channels, direct messages, the
   inbox's count), late as in 2; its open conversation, confirmed again, reads its news when the tab shows, so they come
   one request later than if the hidden tab had read them. Then the rest is read as in 1 and 2, with no wait.

## Amendment (2026-12-28): what was edited, deleted or brought back during a gap

`message_versions` (ADR 0336) records each edit, delete and restore by conversation and moment, so 4 of the decision and
4 of the web's catch-up no longer hold for those three:

1. **The read of what is new says them** (`include=changes` on `GET …/messages`, `changedMessages`): the channel's
   top-level messages changed in the last two minutes, as they are now, and the ids of those gone. That holds a short gap
   (under 10 s), the up to 40 s of silence before it is noticed and the wait of the catch-up. It is the server's clock
   that counts. The page kept here takes them (`withMissed`), except over a message that changed live since the read was
   asked for. No request more, on the web and on the phone; an older server says nothing, as before. The page is read
   whole in two cases: its own first message is gone (starting further down, it would pass for one that no longer meets
   the older pages, which would leave the screen), or, holding fewer messages than a page, it lacks a changed one from
   before its first. A reaction, a card's state, or what an agent added to its own post further up still stays unseen
   until the page is read whole.
2. **The web reads again the older pages on screen** (`olderReread` in `keys.ts`), since the catch-up reads the latest
   page alone. A query stands for them, so they have their turn among the rest of 2: after the conversation's own reads,
   in a hidden tab once it shows, or as the conversation is opened again when the person left first. The rows are read
   200 at a time, one read after the other, and it stops when the person leaves or goes to other messages. With no older
   page loaded, in a thread, or when a stopping server only moved the socket (ADR 0010), nothing is asked. What came live
   meanwhile stays over the read (`rowsReread`).
