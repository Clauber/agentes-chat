# 0212. The iPhone Duo: one phone app that adapts to both screens

- Status: Accepted
- Date: 2026-11-20
- Code: the columns `apps/mobile/src/features/columns/*` (`logic.ts` `columnsOf`, `store.ts`, `open.ts` `openBeside`,
  `Columns.tsx`, `Divider.tsx`, `useStand.ts`, `Ground.tsx`, `focus.tsx`; addendum of 2026-12-31), laid out by
  `apps/mobile/app/(app)/(main)/_layout.tsx`; the width a screen has `src/ui/area.ts`; side insets `useSideInsets` in
  `src/ui/navigation.tsx` (the screen option presets); orientation `src/lib/orientation.ts` (`homeOrientation`,
  `followScreens`, `holdOrientation`, used by `src/features/computer/useSideways.ts`); the window's size class and fold
  `src/ui/WindowShape.tsx` (`useWide`, `useWindowFold`, `DuoProvider`, mounted in `src/providers/AppProviders.tsx`) and
  `src/ui/window-shape.ts`; what floats over a whole screen `src/ui/fold-room.ts` (`foldRoom`, `besideFold`,
  `padPastFold`, `toastInsets`) read through `useFoldRoom`; the native module `apps/mobile/modules/duo-layout`
  (`DuoRegionsView`); the iOS build `.github/workflows/ios.yml`; tests `apps/mobile/test/columns.test.ts`,
  `apps/mobile/test/features/columns.test.tsx`, `apps/mobile/test/fold-room.test.ts`

## Context

The iPhone Duo folds. Closed, the app runs on its outer display, a phone screen whose side controls sit along one
edge. Open, it runs on the inner display, as wide as a small tablet; partially folded like a book, the curve through
the middle of that display reads poorly and is hard to tap, and iOS describes it as a reserved region of the
"division" kind. The phone app was made for one portrait phone screen: locked upright, one pane at a time, and with
nothing kept clear of a display's sides.

## Decision

1. **One app that adapts, by size class.** Compact width (the outer display, every other iPhone) shows the app as it
   was; regular width (the inner display) shows more of it. No feature depends on a pose (book, tabletop, tent) or on
   the hinge's angle, so everything works the same way on whichever screen, and on Android's large screens too.
2. **Side insets in the screen presets.** The option presets every stack uses (`usePushedOptions`, the tabs' large
   title options, the first run's and the links' screens) pad the content by the window's left and right safe-area
   insets (`useSideInsets`), while its background still fills behind them: the outer display's side controls, a notch
   in landscape. A screen that places its own controls by those insets (an agent's computer) takes none from the
   preset.
3. **Free orientation on a large screen.** The app stays upright on a phone's screen and turns freely on a screen
   whose shortest side is 600 points or more (`LARGE_SCREEN`), which people hold and set down every way; opening or
   closing the device moves the app to the other screen's rule. A screen that holds an orientation of its own (the
   agent's computer, ADR 0098) keeps it while it shows. The same rules make the app an iPad app (`ios.supportsTablet`,
   every orientation, Split View): an iPad is a large screen with no fold, so it gets the free orientation and the two
   panes by its window's width, and the Mac runs the iPad app in a window that resizes. On any large width a screen's
   content keeps to a readable column (`READABLE_MAX`, 720 points, `useReadableSide` of its window or pane), its sides
   opening into margins while a cover's sky still runs edge to edge.
4. **Two panes on regular width, split at the fold.** Screens that are a list and its detail (Conversations, Threads,
   Agents, You and the workspace's settings) show both side by side on a regular-width window, as on the web, each on
   the same pieces (`SplitPanes`: the detail drawn afresh per item inside its own error boundary; `PageSplitScreen` for
   a pushed screen that lists pages); its row stays lit while its item shows, and a row that opens anything else still
   pushes it. With nothing chosen, Conversations and Threads open their first conversation; Agents, You and the
   settings show their first page without choosing it (an agent, Notifications, the first section), and Threads and
   Agents say so in a quiet line when the list is empty. The list takes 40% of the width, from 300 to 380 points, then
   a hairline, then the detail. When the device is folded like a book, the split moves so the fold falls between the
   panes: the list ends where the fold's region starts and the detail starts where it ends, with nothing in the curve
   (`paneFrames`). Each pane clips its content. A fold at an edge of the row or outside it divides nothing, and a fold
   across the panes (the device folded like a laptop) leaves the split as it is: lists and conversations scroll across
   it, as the system's own lists do.
5. **A small native module reads the fold and the size class**, since React Native exposes neither the reserved
   regions nor the size class. `modules/duo-layout` is a local Expo module, iOS only, with one transparent view nobody
   can touch (`DuoRegionsView`). It reads `reservedRegions(kind: .division, options: .includeInactive)` in
   `updateConstraints()`, where UIKit tracks the regions read and runs it again when they change, picks the first
   region taller than wide that crosses the view, and sends `onRegions` (`{ wide, fold: { x, y, width, height, active }
   | null }`, in the view's own points) only when the size class or that region changed. One such view fills the root
   for `useWide` and `useWindowFold` (the fold in the window's points: where it is, `active`, and `hasFold` for a
   decision that should hold as the device bends); each `TwoPane` has its own, so the fold comes in the row's own
   points. Only an active region moves anything. Where there is no module (Android, a build from before) or before it
   reports, the window's width decides: two panes from 600 points (`WIDE_MIN`), and no fold.
6. **The system's own pieces wherever they exist.** Navigation stays the system's stacks, tabs, sheets and menus, and a
   screen's header buttons are native header items, so the system keeps them clear of the outer display's side
   controls and moves its presentations around the fold; the app reads regions only for what it lays out itself: the
   two panes, and what floats over a whole screen (10).
7. **A screen shown in a pane draws its own bar.** A pane is not a navigation screen, so `PushedHeader` asks `usePane()`:
   outside a pane it sets the native header as before; inside one (`Pane`, `usePaneHeader`) the pane draws the same
   title, line and actions as our icon buttons in one capsule, with no back button (the list is beside it), and gives
   the screen its width and bar height. Any screen built on `PushedHeader` can be a detail pane without changes. A
   pushed screen shown as two panes (You, the settings) hides its own bar, and its list's pane bar holds the way back
   (`PaneBackContext`). A page done in a detail pane (a form saved) is drawn afresh in place instead of going back
   (`useLeavePage`), and a form with changes not saved asks before another row replaces it, as back does
   (`useUnsavedGuard`, `useSplitGuard`).
8. **Opening and closing keeps the place.** What each split shows is kept per workspace
   (`src/features/shared/split-store.ts`, `createSplitStore`): the person's choice, and what shows while there is none
   (`offer`), which is never pushed. Folding to the narrow screen pushes the choice as a page, in place (`stillHref`;
   the main stack drops that mark once the page is up, so going back slides); unfolding with one of a split's pages on
   top moves it into the split (`splitHandoff`, `useSplitHandoff`): a conversation or an agent's page from the tab
   selected under it (Threads takes what was pushed from Threads, Conversations any other conversation), a page of You
   or of the settings when it stands right over its screen (`routeAbove`). The draft stays (the composer's own store)
   and so does the message read last (`reading-place.ts`), which the next screen opens at without a highlight: the
   same message, not the exact pixel. A form's unsaved changes do not cross over.
9. **Xcode 27 for the iOS 27.1 SDK.** The reserved regions are iOS 27.1 API, in the SDK of Xcode 27.1 (Swift 6.4), so
   the iOS build runs on an Xcode 27 runner and takes its newest Xcode. The call is behind `#if compiler(>=6.4)` and
   `if #available(iOS 27.1, *)`: an older Xcode builds the view without it (no fold, the size class still read), and
   iOS before 27.1 runs it the same way.
10. **What floats over a whole screen keeps to one side of the fold, moved as little as it can be.** Folded like a
    book, the curve takes the middle of a screen that is not split, where the app centers what floats over it.
    `useFoldRoom` gives the side past the window's active fold (`foldRoom`: the trailing side, the leading one only
    when it is the wider), and nothing inside two panes, which keep to one side already. What comes and goes stands in
    the middle of that side, where the guidance sends it since it keeps appearing there as the device closes: the
    toast (`toastInsets`, its width capped to the half), the notice island (unless it grows out of the camera), the
    conversation's date and welcome card, the picture viewer's hint. A control centered on the screen moves beside the
    fold (`besideFold`): a live file's island, the canvas's tools and pen, the computer's capsule. A bar across the
    screen keeps its controls to that side while its background still spans the screen (`padPastFold`): the composer
    of a conversation shown over the whole window, a file's conversation line, the picture viewer's actions, the
    slideshow's controls, the wiki's bars, a widget's field, the effort's ramp. Controls at the screen's edges, content
    that scrolls under the curve and the system's own presentations stay as they are, and nothing changes without an
    active fold: flat, on the outer display or on a phone.

## Consequences

- The module reaches phones only with a new native build; the JavaScript falls back to the window's width until then.
- Xcode 27.0 has Swift 6.4 but not the iOS 27.1 SDK, so it can't build the module: the iOS build needs Xcode 27.1 or
  later. Xcode 26.4 to 26.6 have Swift 6.3, which the check leaves out.
- On Android a large screen gets two panes by its width, with no fold read; a native fold reader there is a separate
  decision.
- A new list-and-detail screen adopts `TwoPane` and `useWide` rather than measuring the window or the fold itself; a
  new control floating over a whole screen reads `useFoldRoom`.
- A grid that takes its column count from its width rounds it to an even number where the window has a fold
  (`useWindowFold().hasFold`, never fewer than two), so the fold falls between columns and nothing reshuffles as the
  device bends. The app's grids today have fixed even counts (Drive and a dashboard two, the stickers four).

## Addendum (2026-11-29): Threads is one pushed list

The Drive took Threads' place in the phone's tab bar (ADR 0035, addendum of 2026-11-29), so Threads is now a screen
pushed over the tabs (`/conversations/threads`) and keeps one pane on every window, a large one included (§4): its list
keeps to the readable column and a thread or mission opens pushed, as anywhere else. Its split store, its own empty
line and its half of the handoff are gone. Every conversation pushed over the tabs, one opened from Threads included,
is now Conversas' to take into its pane when the device opens (§8); Conversations, Agents, You and the workspace's
settings keep their two panes as before.

## Addendum (2026-12-31): the places, and what they open beside them

§4, §7 and §8 put a list and its detail side by side screen by screen: Conversations, Agents, You and the settings each
had a split of its own, with its own store, its own bar in the pane and its own way of handing a page over as the
device closed. On a real device that failed where people hold it most. Open upright, the window is 669 points wide: the
list kept 40% of it for good, the conversation had what was left, and the system's tab bar floated over both. Nobody
could make the list narrower or put it away. Gone with this addendum: `TwoPane`, `SplitPanes`, the split stores, `Pane`
and its bar, the place read kept across sizes. The rest of this ADR stands.

1. **The app's places are the very screens a phone has under its pages; what they open is the page.** They keep the bar
   at their foot (ADR 0035, addendum of 2026-12-22), so a wide window has no tab bar of the system's nor a work line of
   its own any more. The page is the main stack, whole: a conversation, an agent, a file, You, a section of the
   settings. Any row of any place opens beside it, and a new screen needs nothing for it.
2. **The window parts for what is open** (`columnsOf`), by its width and the fold, never by the device's pose:
   - **Parts**: the places have the whole window, as on a phone. As something is opened they narrow to a column, and the
     page slides in beside them, the system's own slide in its own part of the window. Once it goes, they have the window
     back. The iPhone Duo open, upright or on its side, and a small tablet upright.
   - **Beside**: where the page keeps 560 points beside the list, the list is a column always. A large tablet, and the
     iPhone Duo folded like a book: then they part at the fold, nothing in the curve. With nothing open, the list's sky
     goes on to the window's end, and the page's side says in one line that what is opened comes there.
   - **One**: compact width, a phone's app as it was.

   A picture, a presentation and the usage's story take the whole window, and give it back. The stack has the page's
   part alone there, so they are drawn outside it, over the list and the page (`Over`): these stay as they were under
   them, and nothing moves as one fades in or out. What is opened from one comes beside the list, and going back finds it
   as it was left. One opened on the closed device is the stack's own, as on a phone, and stays so as the device opens.
3. **The divider between the two is the person's.** The list goes with the finger and stays as wide as it is let go of,
   from 284 to 470 points while the page keeps 368. Towards the window's side it is put away under the page, which has
   the whole window then, and towards the other side the page closes; one with something not saved goes back to its place
   and asks first. A tap on the divider's bar puts the list away and brings it back, and a screen reader makes it wider
   and narrower in steps. The window upright and on its side keep a width each, on this phone. The page is laid out again
   once, where the finger leaves it, never on the way.
4. **A page opens and goes as on a phone**: the system's own slide, its back button, its swipe and Android's back. What
   is picked in the list next takes its place, and that of whatever stood over it, with no slide, and the row of what is
   open stays marked. The app's router does it as the screen is asked for (`openBeside`): the new one comes over what is
   open and each of those leaves by its own key, in one change of the stack, so the places are never taken with them.
   Nothing else takes a page away: going back, or a picture shown over the window, leaves what was under it. What the
   page itself opens is pushed over it, and its bar has the way back. Which of the two a press meant is where the finger
   came down (`columns.touched`). A sheet asked for on either side comes over the window, the page under it as it was. A
   form not saved asks before it is left, as it does going back. The menu or "New" open in the list closes with a touch
   on the page.
5. **Folding, opening and turning move nothing.** The page's stack keeps its place in the app's tree in all three
   layouts, so what is open stays as it was: the scroll, what is being typed, what stands over it. Closed, the page is
   the phone's screen and the way back leads to the places. Only the places are drawn again in their column. A large
   screen is turned by whoever holds it, never by the app: a presentation and an agent's computer, which lay a phone
   down, neither ask nor offer it there. Asked, an iPhone Duo stays as it is, and an Android turns the whole app around.
6. **The places beside a page count as in sight.** The router has one screen in front, the page, and would tell the lists
   beside it that nobody sees them: they hear the list come and go as focus instead (`ListFocus`).
7. **A screen reads the width it has** (`useContentWidth`, `useReadableSide`), its column's or the window's, less what
   the system keeps at its sides. A sky runs under that too (`useAreaWidth`, `useBleed`): open on its side, the iPhone
   Duo keeps its clock and the bar's buttons in a strip on the right. What is said in a conversation keeps to the
   readable column as any page does, and what floats at a page's foot starts at that column or past the fold, whichever
   is further in (`footSides`). What floats over the whole app has its words and buttons clear of that strip, which holds
   the camera too, closed: a toast (`toastInsets`), a notice, whose glass runs on under it (`islandSides`). What a
   request leaves as it waits stands over the page alone. Closed, a place's words come before its cards (`PlaceTop`): the
   words end before the clock, and the cards, which run to the window's edge, begin under it.
8. **A page's bar keeps its title.** Left to the system, an iPhone Duo (iOS 27, closed or open on its side) puts the
   bar's title away as the page scrolls down and leaves its buttons in their strip. A conversation opens at its end, so
   it had no name, and what the pages draw under the bar follows the bar's height. Our patch of react-native-screens
   keeps every bar still (`UIBarMinimizationBehaviorNever`); from its version 4.31 a prop does (`minimizationBehavior`).
   A page that draws its own title has no title of the system's, and that bar is told to end where it starts: closed or
   on its side, the large title stands on the bar's line and the small one takes the same line after it. Upright, the
   clock is on that line and the top inset is as tall as the bar. `pageBarLines` says where the line is and how much of
   the page the bar covers. Until the system has told the bar's height, the stack takes an ordinary iPhone's for it, and
   each page opened 30 or 54 points off and then moved: `useBarHeight` knows a Duo's from the first frame.
9. **What stands in a bar fits in it on every frame.** The system lays a bar out as its part of the window narrows, and
   puts what starts it and what ends it away in a "…" of its own once the two come too near: 10 points between them are
   too few anywhere, 18 enough up to a column's width, and the whole window of an open iPhone Duo needs 28 (`barAir`,
   read off the Simulator). A place's name has the room of the narrowest its list is on the way (`useBarRun`), and is
   drawn as small in a narrow list as it is once scrolled. The system looks again at what fits only when it is given the
   bar again, so a window that comes to rest at another width gives it (`useResizes`). An iPad's window smaller than its
   screen keeps buttons of its own at the bar's start, 68 points of it: the name begins past them. Upright, the iPhone
   Duo's clock takes the end of the page's bar (`clockOnBar`): a conversation's name stands between its two buttons,
   without the face where both don't fit (`duoRoom`).

Web: its sidebar already folds away.
