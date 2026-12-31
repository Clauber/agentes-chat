# 0341. The conversation happens beside the page

- Status: Accepted
- Date: 2026-12-23
- Amends [0303](0303-personal-browser-devices.md) §2 (the browser credential gains one narrow conversation) and
  [0304](0304-browser-autonomy.md) §1 to §3 (one agent on one tab, what shares a tab, where a critical action is
  decided)
- Builds on [0250](0250-message-origin-and-whose-words-count.md) (whose words count), [0053](0053-routines-unattended-work.md)
  (unattended work) and [0054](0054-fast-browser.md) (plans)

## Context

The extension only lends tabs. To ask about the page in front, a person opens the panel, shares the tab, goes to the
app, finds the agent's conversation, describes the page, sends, and comes back to the tab to watch. The panel shows
verbs ("Click", "Read the page") and never the agent's answer. A critical action is decided only in the panel, within
two minutes, with nothing but a "!" on the icon for somebody who is not looking.

The agent also works slowly there: one action per call and one call at a time per browser, where the agent's own
browser runs a whole plan in a call.

Assistants that live in a browser have the conversation in the side panel. What they don't have is a team: what
colleagues said about this customer yesterday, the proposal in the Drive, the agent whose job this is, and a person who
can answer from the phone.

## Decision

### 1. The panel is the direct conversation

The panel shows and continues the same DM with the agent the app has. Nothing is a second history.

- The browser credential gains one right: to read and post in the DMs between its owner and the agents that owner gave
  this browser. It still opens no channel, no other DM, no file by itself, no settings and no model API. Taking an
  agent off the browser or disconnecting it ends the right at once. Two things go with it, each kept narrow: what the
  team knows about a page (§3) answers with titles and short excerpts from channels, tasks, files and the wiki, and a
  request in these DMs can be refused, but approved only when it is for something this browser would do (§5).
- A message typed in the panel is the person's own words (`origin` `app`), since the panel is our own interface and the
  person paired it. The page it is about travels apart from the words: `meta.pages` holds each address, title and,
  when they chose it, the selected text or the marked element. The agent reads those as untrusted text, never as part
  of the request, and its run counts as one that read outside text (ADR 0117), also once that message is deleted.
- A file, or a picture of the page, goes up by the browser's own route into that conversation and nowhere else.
- A message that doesn't get there stays in its place and says why. Sent again it has the same id, so one that the server
  had after all isn't posted twice. Those to one agent go one at a time, in their order, and one that fails holds none
  back.
- What the app says by itself there, the panel says too, in the language of the browser: a note the server wrote in the
  agent's name, and under a message nothing answers why (its run failed, an admin paused the agents, its computer is
  away). The server words both with the apps' own code, so the extension carries no copy of it.
- One stream (`/events`) brings every one of its agents' conversations to the open panel. It ends when the browser's
  agents change, when its person leaves the workspace and when the server missed some of what it had to tell. The panel
  then opens a new one, with what it may read now. A browser holds 20 at most.
- Only extension pages may post. A content script can offer a selection to the panel. It can't send.
- A page's title, an element's words and a file's name are cut to a length. A long one never keeps a message out.

### 2. Sending is sharing

Sending with the page's chip on shares that tab with that agent, under the grant ADR 0304 describes. There is no
separate Share step. Without the chip the message carries no page and shares nothing. Several tabs can be chosen, one
grant each. Stop, Take over and the end of sharing when the person leaves for another site stay as they are.

### 3. What the team already knows about this page

While the panel is open on a page, it lists up to three things of the workspace about it: messages, tasks and files
with a link to this address, written in any way, then those whose title is the page's own. The server answers with the
owner's own reach (`task-access.ts`, `search.ts`), and only with a title or a short excerpt of a message, who and when.
Opening one goes to the app.

Nothing of a direct conversation is in it: no message, no task and no file tied to one, whoever the conversation is with.
The browser says which address and which title it asks about, so whoever took its credential could look for any phrase.
For the same reason a browser asks 60 times in five minutes at most, which is more than a person opens.

The lookup sends the address without its query and fragment, and the title. A page with no title has its address in that
place, and it goes without them there too. The lookup runs only with the panel open and never in a private window, is not
stored or logged, and has a switch in the panel's settings. No model is called.

On many sites the query says which page it is, as with two videos of one address. So each thing found comes with what
its own links carry after the `?`, and the panel leaves out those of another page. The query of the page in front never
leaves the browser.

It is asked at each page a person opens, so it costs little: it looks links and words up in the index and never
compares spellings, which reads thousands of documents. A server that is busy turns it away first.

### 4. From the page to the request

- **Selected text** offers Answer, Ask and Make a task beside it while the panel is open, and the same in the browser's
  right-click menu at any time. The panel's settings turn the bar off. It never shows over a private field.
- **An answer goes where the person is typing.** Asked for with Answer (`meta.draft`), the agent's words are put in the
  field in front by themselves only when it is empty, marked, with Undo. Written before the person opened a field, they
  wait a minute for one with room for them, unless something else is said. Over words already there, the person presses
  the button. The person sends it.
- **A shortcut sends only itself.** What the person was writing, and the files beside it, stay in the message box.
- **Point at the page** marks one element and sends its picture, address and markup, so "this is wrong" has a "this".
  With a private field in sight the picture stays out.

### 5. A decision is a card in the conversation

What ADR 0304 §3 makes a person decide becomes the approval card every other tool uses, only its owner's to answer. It
shows in the panel, in the app and on the phone, and is asked even for an agent whose approvals are off: this is the
person's own account on somebody else's site. The browser holds the rest of the plan there. The agent's step waits as
any approval does, and the command is made after the answer. The page is checked again then: a control, address or
value that changed asks again.

The card says all that a yes rests on: the site, the control, what it stands beside where that says which one it is
("Delete" in the row "Invoice 3 $30"), and each value whole. An email is there as it leaves, in plain text: drawn as
Markdown, a link would hide where it goes.

The panel approves only what this browser would do. A command, a deploy, a payment by another tool, an email or a step
in another browser of the same person shows there whole and can be refused, and is approved in the app or on the phone,
where the panel takes the person. Which browser a request is for is the one that held its step, the one its first line
names, or else the one the person asked from. The panel also writes as its owner, so whoever took the credential could
otherwise ask an agent for any of these and then say yes to it. A request that somebody outside led to is approved in
the app too.

A site the browser itself keeps from the extension still needs the click in the panel, which the browser requires.

The app's own pages say what they are (`<meta name="agentes-chat">`). The extension keeps agents out of them at any
address, since an agent there could answer its own request. What the person sees on one can still go with a message
(addendum of 2026-12-31).

### 6. Watching a page

A person can have a value on a page watched. The extension looks, not an agent: at the chosen interval it opens the
page in the background, reads the one marked element with packaged code and compares it on the computer. Nothing goes to
the server and no model runs until the condition holds. Then the agent gets one notice in the DM, holding the old value
and the new one as untrusted text, and may only read and answer. One that thinks on a computer is held to that there
too: its turn has no shell, no files and no servers of that computer's own. Acting on it takes the person's own reply.

The interval is 15 minutes, 1 hour, 6 hours or 1 day, with 20 watches at most. A look that fails is tried again after 5
and 30 minutes, and the third miss ends the watch and says so. A threshold ends once it was told. "Any change" goes on.
A paused browser or one with no network skips its turn.

This keeps ADR 0303 §2: no unattended run drives the person's browser. A watch works while the browser is open, and
says when it last looked. A page that signs out, or no longer has the element, stops the watch and says so.

### 7. The agents work fast, and together

Several agents, asked once and with no plan written for them, work in the tab the person is looking at. The first of
them moves a second or two after the request is sent, and they go on without long stops until it is done.

#### One call does a whole piece of work

`personal_browser` takes a script, one action a line, each control named by the words on it:
`set Kick, step {1,5,9-12} = on`. A line may name several controls, and is written out by the server, up to 400 actions
a call. The browser runs it all by itself: a round trip per call, not per click.

- **It runs while it is written.** The call is read as the model writes it. A line goes to the browser as soon as it is
  whole, and those after it join the same plan. A call waits for those written before it in the same message, and is
  made once: a message that breaks and is written again gets what its lines did, not the lines again.
- **Several steps in one visit.** Steps that need nothing seen between them are done in one entry to the page. Each is
  still checked as a single action is. A script stops at the first line that can't run or needs a person, and answers
  with the page as it is then. A button that a row doesn't have is left out, and the ones beside it are done.
- **`set` says the end.** `set NAME = on` leaves alone what is on already. A switch that stays as it was after its click
  is clicked once more, and told if it still does. A word that is neither on nor off turns nothing, and a value that a
  field refuses leaves what it held.
- **Text goes in as it was written.** Between `"""` marks nothing of it stands for anything else, so code and quotes
  arrive whole. A text with `"""` of its own is typed not at all: its agent hears to write `'''` in their place.
- **A risk is said of one action.** A `risk` line holds for the next line that does something. With none after it, the
  agent is told, so no risk is said and lost.
- **What a hand does.** `drag NAME to NAME` moves what the page moves by hand, each of them a control, one of its edges
  or a point of the agent's last picture. `select text` marks the page's own words, for what works on marked words. A
  button that is drawn only under the pointer is used like any other, further down a list too.
- **A name is enough.** When no control has the name a line gives, or several do, the calibrated judge picks the one it
  means from the page's own list, as it does for `browser_do` (ADR 0054). It gets the names of controls, never what a
  field holds, and the address without its query. Not sure, the line fails as it would have.
- **What isn't there has no stand-in.** Whole words count: "Unpublish" isn't "Publish", though it holds it. The words
  after `@` have to be in the row, or over it, even for the last button of its name: with Ana's row gone, `click Remove
  @ Ana` is refused and Bia stays. An agent that hears no tries again, and one that deleted another row can't.
- **What isn't on the page yet can be named too.** The extension keeps, for each site and in that browser alone, which
  control opens what, as its agents' own clicks showed. Only words of the interface are kept: no link, address, long
  number or sentence. So a line names what is inside a closed panel, and the panel is opened first.
- **The answer comes before the hands are done.** Once a script is whole and nothing can get in the way of its last
  clicks, the agent is answered with the page and with what is still being done, and writes on while they are made. It
  hears at the end if one of them came to nothing, and its run doesn't end before they are over.
- **What isn't known is said.** When a call fails halfway, its time runs out or the browser goes silent, the agent hears
  how far it got, or that nobody knows. A turn sent again after that counts the call as done in part, and looks at the
  page before it does the rest.
- **A short loss of connection takes nothing.** For a minute without the server, as while it restarts, the tabs stay
  shared, what a call still has to do goes on, and its answer is sent again until the server has it. Past that the work
  stops, and the sharing with it.

A page is read once it has answered the click before, not while it still draws. An early look costs a whole turn of the
agent's model, far more than the tenth of a second it saves. A page of many controls stays readable: those that only
count up, as the steps of a drum machine or the days of a month, take one line that says which are on. In a named group
of a few buttons, the one that is on says what the others are, and the group is set as a list is. Two controls of one
name are told apart by the words they stand by, or by the button that opened their panel (`Mute @ Bass`). Those hold
when the page draws itself again.

A turn that ends with a reply made only of lines for the browser did nothing: agents that write a call as a message are
sent back once to make it, and the lines are never posted.

With several browsers paired, work goes to the one the request was sent from, whose tab it is about, else to the only
one online. The agent chooses only when neither says.

#### The first moves come from the request itself

A model takes about three seconds from hearing a request to its first line. What the person's own words already say is
done before that, as the run opens and through the Tool Gateway like any call of the agent's. The calibrated judge says
what it is in about a tenth of a second, while the message is stored. It never works anything out:

- a setting or a number that the request names for the page: "in C major", "with the 808 kit", "at 50 BPM". A setting
  is a list to choose from, or a named group of buttons with one of them on. It takes two answers, 0.8 together: that
  the words ask for this value, and that this setting is what they mean by it. "I want to hear the music grow" presses
  no button called Music. A number takes 0.96;
- the folded part of the page an agent's piece is made in, unless what it needs is in sight (at 0.45 and twice as sure
  as of anything else, or named whole by the words). Of several agents, the judge must also say, asked apart, that the
  piece begins beside that button (0.35), and one opens it for all who need it: a second click would shut it;
- the controls it spells out of a row: "the snare on steps 29 to 32", "the kick on every odd one" (at 0.99 for a single
  one and 0.95 for a whole row). A row with one of them in doubt is left to the agent whole. So is a row whose name
  doesn't say all that is asked, as a C5 where the page only has a row called Melody.

It is done only when the judge says that the request asks for something to be done on the page (at 0.6), and never for
an agent whose Approvals are set to ask before everything, nor for one that can't think now: a page isn't changed for a
turn that won't come. A second to answer is all the judge has. The agent then reads the page as it became, told what was
done for it or how far it got, and a click it writes again isn't made twice. A run that starts over doesn't do it again.
Its run holds its own other reads until this first call is on its way, 400 ms at most.

An agent asked beside a page has the browser tool listed from the start, and the page with the request. While the person
writes in the panel, the agent's computer opens the program it thinks with, which otherwise costs the first seconds.

#### Acting first

Thinking before the first call is most of what a person waits for, and in an editor, a form or a board the page itself
answers each step. So where the judge says that an agent's own piece is to be done in the page's controls (0.6, asked of
its piece and not of the whole request), and its effort is on Automatic, it goes without thinking first: Claude Sonnet
5.5 with its thinking between calls only (`between_tools`). A model the person chose stays, and one that can't do this
thinks as usual, as does any agent whose piece has to be worked out before the page is touched. The runner takes the
setting back as soon as the turn reaches for a tool that isn't ours: it goes on every request the CLI makes, and other
models refuse it.

An agent beside a page writes nothing before its first call, and the line the server posts for a slow first turn in a
direct message (ADR 0207, addendum of 2026-12-26) isn't posted there either: the person watches it begin on the page,
and several agents on one request would each announce what is already being done.

Where no judge answers, one page says it by itself: an instrument. What is asked there is to play, and all that goes
before the notes is heard as silence, so an agent beside it plays first, at effort `low`.

A turn that doesn't think has nowhere to work things out but in what it writes. The model's safeguards have taken a long
working-out for a request for its reasoning, and stopped the turn. The runner then sends that same turn once more, whole
and thinking a little (effort `low`): at the agent's own level such a turn thought for minutes. Stopped again, the run
ends and says that the model refused.

It also checks its work in writing as it closes, mostly in paragraphs ahead of the one for the person. The judge says of
each, but never of the last, whether it is a note to itself (at 0.8, within 800 ms). The notes go to the run's trail and
what is left is the reply. In doubt, or with no judge, the message stays whole.

The check at a turn's end reads the agent's own steps and the page as it was left, without what its colleagues did in
the same tab: beside that, true work read as only claimed and was sent back.

#### Who does what

One request can go to several agents (`meta.team`), in each one's own conversation. Nobody plans for the others: a model
that did took from 3 to 13 seconds, and everybody waited for it. The server cuts the request where the person's own
words part, at its sentences, commas and joining words, and the judge says whose each piece is, by what each agent does,
and where on the page each begins, no two at one place. Two asks of about a tenth of a second. A piece is the person's
words and nothing else. What the request says of the whole goes for everybody.

What the judge can't tell is settled as they work: an agent says its part with its first line, and one that takes a
piece a colleague has already is told so before it does anything (0.3, which stopped 9 of 14 repeats and none of 24 that
were not). Each agent answers for its own part alone, in one sentence. The check of a turn's end (ADR 0097) reads the
request with the same division, and counts what was done as the run opened and the clicks still being made as the agent
was answered, which are over by then.

#### Several agents in one tab

ADR 0304 refused this. Each now has a grant, a cursor and control references of its own, and nobody gets the page to
themselves. While others work in a tab, an agent can't take it to another address. A page that keeps its state after the
`#` stays the same page.

Some pages have one of a thing for everybody: a tab in front, a selected item, an open panel. Each agent keeps the place
it chose. Before a step of its that leans on it, what another agent turned is turned back. One in the middle of its
steps keeps its place for a moment, so two that need one place work in it by turns, several steps each. What is a place,
and what it shows, is learned from what each click did. Most clicks take nothing from anybody and wait for nobody. A
control the page drew again is the same one if it is alike in everything but its id. A field that holds other words than
the agent saw is not written over: it is told, once.

After a click on one of a list, an agent writes only in that one's fields. It waits for them, and is told if they don't
come, with nothing written. Where nothing says whose the fields are, it goes on after 1 to 2 seconds. Where the page
shows one at a time, a colleague opens another only once the first agent has used its own. Unsaved text is typed again
once its place is back, or the agent is told that it is gone. Text that its key sent off, as Enter does a comment, is
used, and never typed again.

In an editor of pictures, videos or slides, where an agent is means more than a tab:

- What it selected, and the panel that says how that is set, are its own. A thing its click added is where it is from
  then on. A panel that comes late is waited for, and one that a colleague turned is turned back for any control in it.
- What says how the selected thing is set is told apart from what is one for everybody, as a playhead or a search is, by
  what clicks on other things did to it. Nobody waits for one of those. An agent that needs it for its next step sets it
  again when a colleague moved it in between. That it holds what a colleague wrote stops nobody, unless that colleague
  had selected something by then that it may be of.
- An open menu is its agent's: a click that would close it waits for the choice, 6 seconds at most.
- Turns are fair. Whoever has waited longer goes first, one that has had its turn gives way between two things, and what
  was got back for a step stays until that step is made.

#### A text that several write in

`set` holds all of a field, so in a text of several it would take away what the others wrote. `add NAME = WORDS` puts
words at its end, and `replace "OLD WORDS" = NEW` changes just those where they stand, also while the editor draws
itself again. A `set` over a colleague's words is refused once, with what the text holds now. Nothing is written before
the caret is seen to be in its place, and words that aren't in the text are answered with the nearest that are. A page
that keeps its text in its own address, as editors of music and of diagrams do, stays the same page however that grows.

#### A grid that the page draws

A piano roll, a board or a set of pads drawn on a canvas has no controls to name. Where its pixels show lines at even
steps both ways, six cells or more each way, a cell is called by its column and its row, in the lists any control takes:
`set {1,5,9},3 @ Piano roll = on`. Which cells hold something is read off the pixels too, so `on` and `off` say the end
there as well, the answer lists those that are on, and the panel says the column and the row an agent is at.

Several agents share one drawing cell by cell. A cell that a colleague filled since an agent looked is not emptied by
it. Once it looked it can be, though not in the turn in which that colleague came to want it: it takes one more call to
say that it is meant.

A canvas drawn with WebGL, or with pictures of another site on it, can't be read, and is worked by points of a picture.
Agents aren't kept apart in a drawing whose clicks change other controls of the page. A chart with lines both ways is
told as a grid too.

#### An instrument on the page

No model answers as fast as a beat. Its clicks come some tenths of a second apart, never twice the same, and between two
of its calls pass seconds. So an agent writes its bars, and the page plays them by itself:

    tempo 200 4/4
    play: E5 E5 E5:2 | E5 E5 E5:2
    play: E5 G5 C5:1.5 D5:.5 | C4+E4+G4:3 -
    play all: R2:2 V2:2

- **The lines.** A note lasts one beat, or as many as its `:` says. `+` presses keys together, `-` is silence, and the
  tempo ends with the beats of a bar. A line goes on where that agent's last one ended, or begins at the bar it names:
  `play 5:`. A short bar ends in silence and a long one is squeezed into its own, so a slip in one never moves those
  after it. One with exactly the beats of two or three bars, in notes of written lengths, is that many. What is in the
  same bar sounds together, as two hands do.
- **One clock for all.** Those on one request begin together. From the first line on, the page waits up to 3 seconds for
  who hasn't written yet, and counts a bar, or two beats of a slow one. Whoever is later comes in at the bar being
  played, and whoever comes once all is over isn't played by itself. The first to write a tempo sets it for everybody,
  one with bars of its own before one that only goes along, and the bars before a tune begins go as fast as it does.
- **One tune, and its chords by ear.** Agents on one request write at the same time, so none can go by what another
  writes, and asked for the chords of a song that all of them know, each gave others. So when nobody told them who
  plays what, one has the tune, whole, and every other a pattern in an octave of its own that goes on under it, in notes
  of a chord it doesn't know: `R2` is its root, `T`, `V` and `S` its third, fifth and seventh, and `X4` all of it. The
  page finds the chord of each bar in the notes of the tune, as who plays by ear does: the one of its key that has them,
  changed no more often than they ask for. `[Am]` before the notes of a bar names its chord and is believed. The tune is
  waited for up to 10 seconds. Past that the others play, and it comes in whole at the next bar. What the agents' own
  instructions or the request give them to play goes before all this.
- **No stop between two requests.** What a later request brings begins as the last bar before it ends, and a new tempo
  counts from the next bar on. So does what an agent is asked while it is still at work, from when it reads that. Nobody
  waits for the music to end, and it goes on after its agents have answered.
- **What is an instrument.** A row of tall controls called C D E F G A B with a whole octave of them, which no list of
  letters has. Black keys go by where they stand, whatever they are called. The octave is the one in the names, or 4 in
  the middle of the row. Only a page that has one tells its agents how to play it.
- **What ends it.** Stop in the panel, Take over, Pause, and `stop playing`, each for what that agent still had to play.

A key goes down and up under its agent's cursor as under a hand, and one that several hold is struck again for each. A
browser keeps a page silent until its person has clicked on it: the agent is told so, and asks for that click. Keys on a
canvas, without names or inside a frame can't be played in time, nor can other instruments: their controls are worked as
any page's are.

#### They know of each other

- Every answer says who else is in the tab, what each did since the agent last looked, what each is doing now, in the
  lines they wrote, and where each one's cursor is.
- `say WORDS @ PLACE` tells a colleague something at the place it is about, in sight of the person. Whoever it names
  hears it with their next answer, and at the end when there is none. One who speaks to a colleague that has finished is
  told that nobody will hear it.
- `wait team` waits until each colleague came to as many waits of its own, ended, or has been silent for 3.5 seconds: 45
  seconds at most the first time and 20 after that. The answer shows everybody's work, and the agent makes its own fit
  it in one more call.
- `wait NAME` puts pieces in order: a cut before what is placed by it. It ends when that colleague says by name that it
  is done, or when its whole piece is in. Two that wait for each other don't stand still: whoever waits for something
  that is there already goes on. After 45 seconds the plan stops, since what follows needed it. Everyone still writes
  all of its lines in one call, so the order costs no round with a model.
- A colleague whose run failed, was stopped or waits for a person isn't waited for, nor taken for done: whoever needs
  its work is told that it isn't in. The piece of one that failed or was stopped is anybody's again.
- Agents that got one request don't ask each other about it in conversations of their own (`ask_agent`, `tell_agent`):
  they are sent back to the page, where the others are.

#### What the person sees

The cursor shows the work and never holds it back. It appears at its place with the agent's piece as soon as the request
is divided, lands where a step is done, and goes about the place of its own piece while its agent reads. While an agent
waits for the others, it shows a spinner. A trip is handed to the browser as one animation, so a page that is busy
doesn't make it jump. What several agents set as one is shown by one of them.

#### What was tried and left out

- **One agent that leads**, or one model that moves every cursor: everybody waits for one model, and it writes the lines
  of five one after the other.
- **A program in Rust or a native helper**: the clicks of a call take milliseconds. The time is in the rounds with the
  model and was in our own waits.
- **Doing the first moves in the extension**, outside a run: every action goes through the Tool Gateway.
- **The smallest model without thinking**: it began in under a second, and only the drums it wrote were right.
- **A song's chords from each agent's memory**: with five that play together, two keys a semitone apart sounded for 26%
  of the time with no word on who plays what, and for 17% with the chords recalled. By the tune's own chords it was
  between 0 and 3%.
- **Warming the model's cache while the person types**: it costs on every message begun, sent or not.
- **A lock on the tab, or a tab each**: behind a lock the agents wait for one another. In tabs of their own they don't
  see each other's work, and the person sees none of it.

### 8. Permissions

`contextMenus` is added and shows no warning. `notifications`, `webNavigation` and `debugger` are not used: a new
permission with a warning turns an installed extension off until the person accepts it, and `debugger` would let us act
outside the page checks. Notices reach the person as the workspace's own do.

So the extension does not read a page's earlier console errors, and controls that accept only a physical input still
need the person.

### 9. Outside the panel

A request with no page beside it runs as it did: the same prompt, the same tools, the same rule for who may do what and
for what asks a person. Two things change everywhere. Agents that one message calls to the same computer start together:
one that came to its gate at the same moment as another could wait 10 seconds there with nobody in front of it. And a
reply that the model's own safeguards stopped says that the model refused, and no longer that the program failed.

## Consequences

- A stolen browser credential now reads the DMs with this browser's agents and writes there as their owner, where before
  it could only act on offers. It can look for an address or a title in channels, tasks, files and the wiki, slowly, and
  gets titles and excerpts back. It can approve what this browser would do on a page, and nothing else. It stays
  revocable in Devices, limited to one workspace and one person, and kept where only extension pages read it.
- An older server has no conversation route: the panel then offers what it offers today. An older extension keeps
  working on a newer server.
- Agents in one tab can still undo each other's work, as people in one document can. Their pieces, and what each answer
  says about the others, keep them apart.
- One request to five agents costs five turns, and a few questions to the judge.
- What acts on a page runs in the page itself and not in the frames of other sites inside it: an editor that a site
  only embeds is out of reach.
- Without Jev there are no first moves, no division of the request and no names by meaning: each agent takes a piece as
  it starts, and its first line comes when its model writes it.

## Addendum (2026-12-31): an agent sees a page of the app, and never works in one

§5 keeps agents out of the app's own pages, and the panel took that for no page at all. With the app in front, as it
often is, the message box had no chip, and an agent asked about "this tab" answered that it couldn't see it.

What an agent may do there stays the same: nothing. No tab of the app is shared, whoever asks, and none of an agent's
steps runs in one. What it is told changes.

- **The chip shows there too.** It is on as on any page, and comes off the same way. A message sent with it on carries
  what the person has in sight at that moment, in words (`meta.pages[].shows`): what stands over the page, its main
  part, what is beside that, how its controls are set, then the app's menu. The panel's own script reads it once
  (`sight.ts`), 8,000 characters at most. What takes a scroll or a click to see isn't in it, and a message sent again
  later still says what was there the first time.
- **It is outside text, as the rest of the page is.** A page of the app shows what others wrote, a customer's email
  among it. An agent has only the latest one in its context, and neither the app nor the panel gets it back.
- **What the app marks as private is left out** (`data-private`): a key or a code shown once, an address that works for
  whoever has it (an invitation's, a webhook's, a file's public link), a pasted `.env`, and a confidential thread, which
  no agent but its own reads (ADR 0190). A new screen that shows something private marks it, with `CommandBlock`'s
  `secret` or by itself.
- **A confidential thread is left out in the thread itself and where other screens list its words.** In the thread that
  is its messages, the reply being written there and what a run of it shows before it posts. The server gives those words
  to whoever may read them in the lists too, so each line there says that it is confidential and the app marks it
  (`sealed`): the last line of a conversation, where the person was, what is unread, the replies an inbox item groups, a
  pin, a comment on a picture or a canvas, and what another thread takes from it. A dialog or a tip drawn out of a marked
  part takes the mark along. An app that has the thread on screen, or in a list, hears of its mark as it is made.
- **What of it has no mark yet**, as far as we know: a file of it opened by itself, what its run asks for or is doing where
  that shows outside the thread (the inbox, over another conversation, the task manager, a task), and what the person
  writes of it elsewhere, as an answer from the inbox or a passage quoted in another conversation.
- **Selected or pointed at, it isn't told either.** Words the person has selected go with their message only when nothing
  private is among them, nor is the field they are in. A link's field selects itself at a click, and the browser keeps
  those words selected once the person has gone on to Copy, so where the words stand decides, not where the focus is. The
  right-click menu alone passes any words on: there the person picks them to be sent. A part the person points at goes
  with its markup, and a link in it with its address only when that is a workspace's page (`/org/…`) or another site's,
  this one without what follows its `?`: any other may be a key itself.
- **The server has a net for a screen that forgot its mark.** In what was in sight, selected or pointed at, it masks what
  looks like a credential. It also cuts an address of the app to its site, unless it is a workspace's page (`/org/…`):
  any other may be a key itself, as an invitation's or a password reset's is. The panel does the same with the page's own
  address. A short code looks like nothing in particular, so only its mark keeps it.
- **An agent's words are never put in a field there.** What is sent from the app counts as the person's own words (ADR
  0250), so the panel offers only to copy them. Selected words get no bar beside them, what the team knows isn't looked
  up, and no value there can be watched.
- **A page that doesn't answer** within 2.5 seconds goes with its address and title. The agent is told so, and asks for a
  picture when it needs one.

An older extension goes on showing no chip there, and an older server leaves out what the page showed.
