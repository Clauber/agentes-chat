# 0339. One look for the phone app: sky, paper and glass

- Status: Accepted
- Date: 2026-12-27
- Amends, on the phone: 0035 (its look), 0273 and 0277 (a request's sheet, which buttons are capsules), 0218 §6, 0148
  §3, 0128 §5, 0135 §8, §15 and §16, 0196 §5 and §9, 0198 (how the phone shows them), 0199 §9, 0200 §5, 0208 (a PDF's
  pages), 0016 (the app store, addenda of 2026-12-13 and 2026-12-17), 0280 §11, 0023 (the wiki's pages).
  On every app: 0199 §3 and 0276 §5
- Code: under `apps/mobile/src`: the kit `ui/{palette,rhythm,radius,type-scale,entrances}.ts`, `ui/Dock.tsx` over
  `ui/dock-shape.ts`, `ui/PageChip.tsx`, `ui/Glass.tsx`, `ui/GlassTabs.tsx`, `ui/SheetHead.tsx`, `ui/tray.ts`,
  `ui/finger-menu.ts`, `ui/scroll-physics.ts`; the moulds
  `features/shared/{PlaceScreen,PaperScreen,PaperList,PaperPage,SkyPage}.tsx`,
  `features/shared/{SheetHost,PickerSheet,WaitingCard}.tsx`; "New" `features/tabs/BarGlass.tsx`,
  `features/new/MakeGrid.tsx`, and what is written there in one line `features/new/{useWriting,WriteGlass}.tsx` over
  `write.ts` and `read.ts`; the agent's page `features/agents/page/*`; the live files
  `features/live-files/*`; every other file `features/files/viewer/*`; native modules
  `modules/{finger-menu,edge-grip}`; `patches/react-native-reanimated@*.patch`

## Context

The phone drew each screen to its system's own look, Apple's on an iPhone and Material's on Android, one screen at a
time. Looked at together, 64 of them stood 42 on gray and 22 on white, under four kinds of sheet head, with 31 icons on
colored tiles, boxes inside boxes and up to three bars one over the other at a screen's foot. Nothing said that two of
them were one app, nor what to look at first. The conversations' list and the conversation had been redone by then and
read well beside the apps people use all day, so the rest showed.

## Decision

### 1. Three materials, each with one job

- **Sky** says where one is and who is alive. The pixel sky stands over each of the four places (Conversas, Drive,
  Agentes, Caixa), over an agent's page and behind an agent's computer, and an agent at work moves. What lives is
  pixels, the rest is paper: no page one reads is decorated with it.
- **Paper** is what one reads and acts on: a white page, black in the dark theme, on every screen. Space makes the
  groups. A soft card stands only around what can be acted on, never inside another. A file shows its own page, and
  never inside a drawn window of another app.
- **Glass** is what floats and the thumb touches. On iOS 26 it is the system's Liquid Glass, before it a blur, and on
  Android an opaque lifted fill. A glass comes and goes by its own effect, never by an opacity: the system draws none
  under one.

Color belongs to people, agents and files. What the app draws itself is ink, with one ink button on a screen. What a
finger presses alone is a capsule: §2 of ADR 0273's addendum of 2026-12-22 kept that for a request's two buttons, and
now only the small ones inside a conversation keep their corner of 30%.

### 2. The moulds

- **A place** (`PlaceScreen`): its name in the bar over its sky, a strip of what is going on now, one capsule of
  filters, a list on the paper. The four share it, so a finger finds the same thing in the same place. What arrives in
  the strip while someone looks stands after what is there, and the strip keeps its height: nothing takes the place of
  what a finger is about to press.
- **A page** (`PaperScreen`): the way back and at most two buttons; the title large in the content, small in the bar
  once it went under it; what one must know as chips under the title; one glass at its foot, or its one action. The
  title is the name of what the page is about (a task's, a routine's, an event's), not of its kind. The bar stands on
  the page's own color, with the system's edge effect off. On Android it takes its tone as something scrolls under it,
  unless what stands under the bar stays there (a sheet's letters). Over a drawing that runs to the screen's edges the
  facts float, each on a glass of its own, and say only what one must know now.
- **A place of two halves** (`CalendarPlace`: the agenda and the routines) has their names in its bar, as one capsule in
  the title's place, and each half stays where one left it. The agenda is a day on its hours under a head that stays:
  its week, which unfolds into the month under the finger, and what the day has with no hour. The hours never move as
  the head changes. An event opens in a tray over its day, one of the person's own Google Calendar and a reminder that
  hasn't come yet too, and a time an agent proposes is answered among the hours.
  What acts on the whole list of routines (its order, picking several) is in a menu at its head's end: the bar has room
  for one button beside the two names.
- **A routine reads as one sentence** (`RoutineSentence`): when it runs, who does it, where it delivers and when it
  posts. Each of those parts is pressed to change it, and its page saves it as it is picked. What a pick can't hold (an
  event and its filters, words of one's own) goes on in the form, which is the same sentence over what isn't saved yet.
  A when the app can't take apart is said whole and never replaced by a pick made on its hour.
- **The app store** (`AppStoreScreen`) has apps as a phone's own screen has them: a mark on a soft tile over its name,
  four to a row. What is connected leads the page with a pixel on its corner, as the face of somebody who is here has
  one, and opens its connection. What waits for the person comes first there, its pixel red and what for under its name.
  The page's glass looks for an app as one types, among what is connected too, by the name it has in the workspace.
  Found there, or on its category's page, an app is a row with its kind and what it does, which its tile says to a
  screen reader alone.
- **Skills** (`features/skills`) are what the agents know how to do, each with the faces of who knows it. One teaches
  them something new in the page's glass, in one's own words: it comes back written, to read, to give to agents and to
  save. A skill's page is there to be read (who knows it, its steps, where it was used, what changed in it), and its
  glass takes what should change, shown beside what it says today before it is applied. What a link or a .zip holds is
  read on a page of its own before any of it is installed.
- **Dashboards** (`features/dashboards`) open on the board looked at last. Its title is where the others are listed,
  each with the mark of who sees it, so there is no page of boards. The board's glass asks about the numbers whoever
  keeps them. A widget keeps the card every app draws (ADR 0135 §21) and is opened to be read: when its numbers came and
  when the next ones do, then what came of the last times. Its glass asks its agent for a change, which shows on that
  page and in no conversation. Held, its card opens what can be done to it. A new widget is still the card one writes on,
  and what else it needs (its agent, its format, its size, how often, its board) is picked where it is pressed.
- **The wiki** (`features/wiki`) is found by place: the pages pinned in it, then each folder under its name with how
  many pages it holds and the first ones of them. A page is there to be read. Who wrote it last, who sees it when that
  isn't everybody and the agents that use it are its chips, a task is ticked where it is read, and what links to it
  stands under its words. Its glass asks whichever agent writes it for a change, or, for who only reads it, about it.
- **A long text** (`MarkdownPage`: a wiki page's, a task's description) is written on a page that grows with it, its
  title going up with the words. The signs it takes are the glass at its foot, which grows into the pages one may link
  to as `[[` is typed. How it will read is a look away, with the words still there. When somebody saved the page
  meanwhile, a tray shows where the two differ and one picks which stays. A name the server refuses is asked for again
  there. Nothing written is lost.
- **An agent's page** (`SkyPage`): the agent on its sky, what it does now and its computer, what waits, what it does by
  itself, what it uses, its month. Each thing is said once and changed where it is said. It has no message field.
- **A sheet**: one head with its title and its ×, one foot. A foot has one button, or two side by side with the main
  one at the end. An offer or a confirmation has its one button and the ×. A step goes on inside the same sheet, and
  what one began to write there is held before it closes.
- **A menu at the finger**: a short choice opens as the system's own menu where the finger is, with no title. It takes
  at most 8 rows of at most 44 letters, with icons or agents' faces. What needs a question, a note, a search, a switch,
  a tree, people's faces or logos keeps the sheet, and so does a press no finger made (a screen reader's). On Android
  the menu is white, with its check before the words, 8 from the screen's side. A pick is done, and what it opens comes,
  as the menu begins to leave: the end the system tells of comes over a second after the menu is out of sight.
  One opened while somebody writes leaves the keyboard, and what stands on it, where they are: Android's takes no focus,
  and the iPhone's opens in a window of its own that is never the key one.
- **A choice is made where it is pressed** (`pickOne`, `pickSeveral`), over the page or the sheet that asks for it and
  never on a page of its own: an option, an agent, a person, a project, a column. Where several may be in (who a task is
  for, an event's guests, who may call an agent) the sheet stays, each touch counts at once and there is nothing to
  confirm. In a long list who is already in stands first. What the server refuses goes back to the last choice it took.
  Who sees a task is saved once, with its button, since each change of it is a line of the task's history. A choice
  keeps a page only where it holds more than names: a role with what it gives, the channels and agents of an invitation.

### 3. One glass at a page's foot, which takes the shape of what is in one's hands

`Dock` replaces the bars that stood one over the other. At rest it says what the file's agent may be asked, or what is
going on in its conversation. Pressed, it is the place to write, over the keyboard, and then says that the words went,
with the conversation a touch away. With something chosen it holds what can be done with it: a paragraph's styles, a
cell's words, a drawing's tools. The agent's face is in every shape, so a change to what is in one's hands is asked for
from there without leaving the file. Words left unsent are the conversation's own draft. Where there is no room for all
it says, it leaves out the agent's name, whose face is beside it.

A page with a conversation of its own (a file, a task) is written to there. One without (the tasks, the calendar, a
routine) names its agent and is written to in one's own conversation with them.

"New" is a shape of the same kind, at the foot of the four places: the search's glass grows upwards into a tile for each
thing one may start (a task, an event, a live file, or what the place in front makes) and the faces one may talk to, the
last ones first. The field stays where it was, and what is typed in it then finds a person or an agent. On a large
window it opens in the places' column, which has the same bar (ADR 0212, addendum of 2026-12-31).

A task, an event or a routine is written there in one line, and at the foot of the tasks, the calendar or the agent's
page one begins it on. Under the words stands what they make, a chip for each thing there is to say of it: who, the day,
the hour, how often. What the words say of it is marked in the line and in ink on its chip as it is typed, the rest is
paler, and a touch on any chip changes it. The last thing said counts. What the page has in sight is said from the
start: its project, its day, the hour that was held, its agent. The phone reads the words itself, by a small table of
each language (`read-words.ts`), so it answers at every letter and with no connection. It reads less rather than wrong,
and what it didn't understand stays in the name. "More options" goes on in the whole form with all of it. Once made, the
same glass says so, with the way there. Closed, or refused by the server, nothing written is lost.

The message field says things of its own the same way. What there is to know about a message before it goes (an agent it
names isn't in the channel or won't answer, the text is too long, AI isn't allowed yet) is a row of the field's own
glass, over what it answers and its files, never a bar on top of it. Its mark stands over the "+", its words start where
the message's do and its close is over the send button.

What one is doing stays under the thumb and the page never jumps. On an iPhone a field asks for the keyboard two frames
after it is drawn. On both systems it lets go of the keyboard first and the page changes after it. The glass goes up
and down with the keyboard, in the keyboard's own animation.

### 4. How things move

- What comes into a list shows once the others have made room for it, and what leaves closes its place.
- What one picks shows at once. Refused, it goes back and says why. Saves of one kind go one after another.
- What is deleted says so, with the way back.
- What scrolls on a camera of its own (a sheet, a canvas) goes on after the finger as each system's own lists do, and
  gives way past its ends on an iPhone only. A finger that rested throws nothing.
- With Reduce Motion on nothing travels and nothing waits for an entrance.
- A search as one types says it is loading only once it is late (600 ms).

### 5. Requests

What waits is decided on the inbox's own cards, and each opens a sheet that leads with what it does, then the why, then
its facts and what it changes in place. A request to read first is decided at the end of its words. The screens for a
request's details and its whole text are gone. "Resumo de hoje" is in the inbox's ⋯.

### 6. Files on the phone

The four live ones are pages of §2 with the glass of §3. The names under a file's title lead to where those people are
and follow them, which replaces the screen of who is here (ADR 0196 §5).

- **A document** is read in the phone's own type. A tap writes where the finger is. A finger that rests chooses that
  block, and the ones it goes over from there; its two ends are then taken on by round handles, by words within a
  paragraph's text, and code, pictures, tables and lines whole. What is chosen is held by its letters, so it stays on
  the same words while others write. A message about it names its first and its last block (`toBlock`, ADR 0199 §3),
  and an agent is told "blocks A to B". Signs typed at a line's start make its style, as on the web.
- **Slides** stand one under the other, each opening on a page of its own with its notes and its layouts.
- **A spreadsheet's** title goes up with its rows and leaves them the screen, its sheets' names and letters staying. A
  tap chooses, a second one writes, and writing goes on from cell to cell with the keyboard up. What others put in
  never moves what one reads or writes in. A screen reader goes through it as one value.
- **A canvas** opens on all of it, up to 50 times smaller than its own size, and goes on showing all of it as others
  draw until someone moves it. A finger takes the thing it is on, and a line only where it is nearer to that line than
  to the thing's edge. A drag moves only what is already chosen, and near an edge it takes the plane along. Two quick
  taps show everything, or come to its own size. What one adds goes in free room nearest to what one looks at. A note
  grows with its words. Notes keep their bright paper in both themes with words that read on it, where the web darkens
  them.

What a press takes, what a copied group is, how a picture is cropped, what sorting moves and what a sum adds are one
rule in `packages/live` for every app, so some of these changed on the web too.

Any other file, uploaded or made by an agent, stands on a page of §2 too, with its name for a title, whole and parted
where its card parts it. Its chips say who changed it last (or which version of it this is), who sees one that isn't
everybody's, and what it is. A copy to send is in the bar and the rest in its ⋯. Under them is the file itself, as its
kind reads best:

- **Words** are on the paper: Markdown as a page of the wiki, code and text line by line, a change of code file by file.
- **A page** (HTML, a Word document) runs from the bar to the screen's sides, apart from the app as ever (ADR 0019), and
  ends over what floats at the foot: a bar the page keeps at its own end stays in reach. An HTML page looks as whoever
  made it chose. A Word document comes from the server with no look (ADR 0198), so it takes the app's: its type at the
  reader's own size, its colors in both themes, and a wide table that moves sideways by itself.
- **A workbook** stands on the page of a spreadsheet and **a deck** as our own slides do, with one button at the foot:
  an editable copy. What one chooses in a sheet takes the button's place, to be read whole and to be copied. Where the
  file says no widths, as a CSV can't, a column is as wide as its words.
- **A PDF's** pages stand one under the other and come up to four times nearer, sharp again once the fingers leave.
  Which page one is on stands in the glass, and a press on it turns the glass into the way through all of them. A finger
  that rests on a page asks about that spot of it, and what was said about one is pinned there (ADR 0208).
- **Any other** says that it opens in another app, with the button that sends it there.

Photos and videos open in the picture viewer, black and edge to edge, as before.

### 7. What we patch

Each of these goes when its library does the same:

- **Reanimated 4.7.2.** On a busy Android phone the last frames of a layout animation were lost and rows stayed
  invisible. On an iPhone its writes stood still while React had a commit on its way, so a glass left the keyboard
  behind: what needs no layout is now written to the views at once.
- **react-native-keyboard-controller.** On Android it threw a page to its top as a field that was only just laid out
  took the focus.

## Consequences

- One look on both systems, so a screen is designed once. Each system still keeps its own switches, alerts, menus,
  keyboard, scrolling, share sheet and way back.
- The kit's rules, and the ones the platforms force on whoever writes a screen, are in `apps/mobile/AGENTS.md`, each
  with the check that holds it.
- The web keeps its look. What the two share is their words, their rules and the agents.
- The viewer of photos and videos keeps a ground of its own and wears the sheets, menus, rows and colors.

## Rejected

- **Each system's own look, done well.** Two designs for every screen, and neither of them ours.
- **Gray pages with white cards.** Gray over gray read as cheap, and every group became a box.
- **A bar for each thing at the foot** (the agent, the format, the comments). One over the other they took the room of
  what one came to read, and the thumb had to find its bar.
- **Asking the agent on another screen.** The conversation is a touch away, but one asks while looking at the thing.
- **A form for each thing "New" starts.** Six fields stood between a thought and its task, and most were left as they
  were.
- **A model that reads the line.** It would understand more of it, a second after each word, at a cost, and not at all
  with no connection. Who wants that asks an agent.
- **One native text view for a whole document**, for the system's own selection across paragraphs. It holds no tables
  and no one else's caret, and what others write would be written into the very text one is typing in.

## Amendment (2026-12-30): the web takes the phone's grays, and a dark theme in three tones

The web's dark theme was a warm charcoal page under warm gray cards, what the phone had left behind (ADR 0035, addendum
of 2026-12-22), and its light page a step off white. A card stood 1.14:1 from the conversation under it, a channel
already read 7.3:1 from the list, and the inbox's count 1.2:1 from its row. Its layouts, parts and words stay as they
are. Its colors are now the phone's idea: every gray leans slightly to blue, a light page is white, and words, lines and
cards stand further from what is behind them (`packages/ui/src/styles/tokens.css`).

- **The dark theme comes in three tones**: Graphite (its pages `#121213`), Dark graphite (`#0c0c0d`, what everybody
  starts with) and Black (`#000000`). One is picked right under the theme in Settings › Appearance (ADR 0159) and kept
  on the device, as the theme is: how dark a page should be depends on the screen and the room.
- **A tone changes the grounds alone**: the page, what stands on it and what is pressed into it. From Graphite to Dark
  graphite the cards, the fields and the menus go down with the page and stay as far from it, since a page that darkens
  by itself leaves its cards looking pale. On black they are Dark graphite's. The sidebar is black in the three, and the
  words, the lines and every color are the same, so a screen is drawn once and measured in each
  (`packages/ui/test/theme-contrast.test.ts`).
- **A fill made of a share of the ink**, as a row under the pointer, gives less light the darker its page is, and was
  gone on black. `--tint-lift` adds to that share what each tone's page needs. On a card it adds nothing.
- **It is there at the first paint.** The page's own script sets the tone (`data-dark` on `<html>`) with the theme, so
  no page opens in one and turns to another.
- **What nobody picks for keeps the default**: a public page, a chart's picture, the desktop app's own windows. An email
  takes the default's near-black page and never `#000000` or `#ffffff` in a dark rule: some mail apps leave those as
  they were.
- **The phone has no such choice.** Its page is black already.

Rejected: black for everybody, the most contrast and the hardest on the eyes for who reads for hours on a large screen;
a tone kept in the account, for the same reason the theme isn't; a tone for the sidebar too, since a sidebar as light as
the conversation takes the conversation off the top.
