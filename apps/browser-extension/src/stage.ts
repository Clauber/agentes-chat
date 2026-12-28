/**
 * Several agents on a page that has one of many things for everybody: one tab in front, one selected item, one open
 * panel (ADR 0341 §7). Nobody gets the page to itself. Each agent keeps the place it chose, and before a step of its
 * that leans on it, what another agent turned is turned back. One in the middle of its steps keeps its place for a
 * moment: a click that would take it away waits, so two that need one place work in it by turns, several steps each.
 * Most clicks take nothing from anybody. What is a place, and what it shows, is learned from what each click did.
 */

/** A control as the stage knows it. */
export interface Piece<E> {
  el: E;
  /** Its kind and the words its series shares: “Select clip …”, “Padrão …”. */
  family: string;
  /** How a series that counts ends: thirty steps of a drum machine are alike, whichever instrument they are of. */
  shape?: string;
  /** The page itself says it is where one is, and not a setting: a tab, an item of a list, what opens a panel. */
  place?: boolean;
  /** Of those, one that shows a part of the page, as a tab or what folds, and is no item of anything. */
  part?: boolean;
  /** It opens a menu, which is there for one choice and closes by itself. */
  menu?: boolean;
  /** It is something to do, as an item of a menu, and no place to be at. */
  acts?: boolean;
  /** It is a drawing, whose controls say nothing of what a click did to it. */
  draws?: boolean;
  /** How it is drawn, whatever it is called: the one button that every row of a list has, or the names in one. */
  like?: string;
  name?: string;
}
export type Control = Omit<Piece<unknown>, "el" | "name"> & { name: string; holds: string };
/** The page at one moment: all its controls with what they hold, and those that are on. */
export interface Shown<E> {
  on: Set<E>;
  controls: Map<E, Control>;
}
/** Controls of which one is on at a time, as far as clicks have shown. */
interface Group<E> {
  families: Set<string>;
  /** The parts of the page that change with the one that is on. None known: it could be any. */
  areas: Set<E>;
  /** A tab another agent turned is turned back for whoever saw it. Its choice of a drum kit isn't. */
  place: boolean;
  /** The names of all that its clicks showed or changed. */
  shown: Set<string>;
  /** One was seen to take the place of another. */
  one: boolean;
  /** The series whose clicks were seen to leave none on: a button that removes it, or a choice that lets go of it. */
  ends: Set<string>;
  /** Who chose in it last, and when. */
  last?: { actor: Actor<E>; at: number };
}
type Choice<E> = {
  piece: Piece<E>;
  /** The page says that it is on. Else nobody can tell, and it is never clicked again unasked. */
  marked: boolean;
  /** When another agent's click turned it off. */
  taken?: number;
  /** It was on when this agent looked, and it never clicked it. */
  seen: boolean;
  /** When a step of this agent's was last about it. */
  used?: number;
  /** What wasn't there before and came with it: what a panel begins with, or a thing the click added. */
  brought: E[];
};
/** What a click brought up: one control in it, and what was clicked, by its name too. */
type Box<E> = {
  el: E;
  one: E;
  from: E;
  by: string;
  /** A part that was closed, and nothing the click added. */
  closed?: boolean;
  /** It shows how the thing that was clicked is set, for as long as that is the one selected. */
  sets?: boolean;
  /** Nothing outside it can be used until it closes: the series of what opens it. */
  covers?: string;
  /** It may be what the page says to what the click did, and one click more would do that once more. */
  answers?: boolean;
  /** How what was clicked is drawn (`Piece.like`). */
  like?: string;
};
/** One agent on the page. */
export interface Actor<E> {
  /** Where it is, in each group, in the order it got there. */
  choices: Map<Group<E>, Choice<E>>;
  /** What its clicks brought that came on: the thing it is at may be one of them, and how that is set is too. */
  came: E[];
  /** What it was brought with: a click on any of that by somebody else sets the thing and takes no place. */
  showed: Set<E>;
  /** What was on when it last saw the page, by family. */
  saw: Map<E, string>;
  /** Until when it is in the middle of its steps, and whether all that is left of those only looks. */
  until: number;
  looks?: boolean;
  /** Since when it has been at them without having to wait, and when it made the last one. */
  turn?: number;
  last?: number;
  /** Its last step chose something, and what it did that for is still to come. */
  chose?: boolean;
  /** The fields it wrote in for what it has yet to do: a playhead or a search is one for everybody too. */
  wrote: Set<E>;
  /** Those that it still had to use as its steps were over. */
  left: Set<E>;
  /** Since when it waits for others, for whom and when it last asked, and the field or the place it is about. */
  since?: number;
  wants?: { of: Actor<E>; at: number; field?: E; group?: Group<E> };
  /** It got back what others took, for a step it has yet to make: until then it is at all it has. */
  due?: boolean;
  /** When it clicked what opens something over the whole page, until that is there. */
  covering?: number;
  /** When it clicked what has drawn nothing yet, until it goes on. Only that list waits for one that is on now. */
  awaits?: { at: number; list?: E };
  /** What its last click brought up, when another agent clicked outside it, and when such a click closed it. */
  box?: Box<E> & { outside?: number; shut?: number };
}
export const newActor = <E>(): Actor<E> => ({
  choices: new Map(),
  came: [],
  showed: new Set(),
  saw: new Map(),
  until: 0,
  wrote: new Set(),
  left: new Set(),
});

/** What goes with the one that is on of a series, by its name. */
type Goes = {
  all: Set<string>;
  /** How that one is set, and no lone value elsewhere, as a playhead that moves to it. */
  sets: Set<string>;
  /** Fields that went on holding what somebody wrote there as another one came on. */
  stays: Set<string>;
};
/** What a click did, once the page answered it. */
type Did<E> = Pick<How, "back"> & {
  by: Actor<E>;
  piece: Piece<E>;
  before: Shown<E>;
  /** The controls it showed or changed. */
  shown: E[];
  /** What was on where something else is now. `sure`: they are of one series, so a click on it again only shows. */
  instead?: { el: E; sure: boolean };
};
type How = {
  dragged?: boolean;
  /** It is no step of its agent's, and only gets back what that one had. */
  back?: boolean;
};
type Effect<E> = How & {
  /** Something was written just before it, and what that changes on the page may still be to come. */
  late: boolean;
  by: Actor<E>;
  piece: Piece<E>;
  before: Shown<E>;
  at: number;
  /** The page's count of changes, and when it last went up. */
  count: number;
  moved?: number;
  /** The parts of the page that clicks like it changed before, until one of them does. */
  expects: E[];
  /** It selected something and nothing showed that yet: how often the page had changed by then. */
  silent?: number;
};
export interface Page<E> {
  isOn(el: E): boolean;
  /** Still there for a person to see. */
  shows(el: E): boolean;
  contains(outer: E, inner: E): boolean;
  parent(el: E): E | null;
  /** The same control after the page drew it again. */
  now(el: E): E | undefined;
  /** Its name as it is now. */
  name(el: E): string;
  /** Of controls alike: this one can be that old one, by where each stands. */
  again?(el: E, old: E): boolean;
  /** What this agent clicked last is gone with all that it stood in on its list. */
  went?(actor: Actor<E>): boolean;
  /** The list this agent's last click was on, while nothing but a mark came of that. */
  list?(actor: Actor<E>): E | undefined;
  /** This one is in the same row of its list as what this agent clicked last, and that was `clicked`. */
  isBy?(el: E, clicked: E, actor: Actor<E>): boolean;
  /** The box that another one opened may be the only one, which a click on this one takes. */
  mayTake?(el: E, box: E, opener: E): boolean;
}

/** The page answered a click once it changed and then stayed still for this long. */
const STILL_MS = 30;
/** One that changes nothing has this long to begin, and one that never stays still this long in all. */
const SILENT_MS = 90;
const SETTLED_MS = 400;
/** Many a page marks what is selected first and shows it a moment later: where it is known to, and where it isn't. */
const EXPECTS_MS = 300;
const LEARNS_MS = 200;
/** What a click brings may take this long, as a panel that is loaded first. */
const BRINGS_MS = 1_000;
/** What somebody wrote can change other parts of the page this much later. */
const LATE_MS = 300;
/** Nobody waits longer than this for the others' steps. */
const MOST_MS = 6_000;
/** One that went on to something else keeps the place it was at for this long. */
const KEEPS_MS = 500;
/** With others waiting for it, one goes on from thing to thing for this long, and then gives them this long to begin. */
const TURN_MS = 1_200;
const YIELDS_MS = 600;
/** One that waits asks again and again. After this long it doesn't any more. */
const ASKS_MS = 150;
/** More that come on at once are data, not where somebody is. */
const PLACES = 4;
const FEW = 2;
/** On or off by themselves: how something is set, and no thing somebody is at. */
const SWITCHES = /^(switch|checkbox|radio)\b/;
/** What it is called is what it is, and many a page uses the element of one for another. */
const TABS = /^tab\b/;

/** The words the controls of one series share. */
export function familyOf(kind: string, label: string): string {
  const words = label.replace(/\d+/g, "#").split(" ");
  return `${kind} ${words.length > 1 ? `${words.slice(0, Math.min(2, words.length - 1)).join(" ")} …` : label}`;
}

export class Stage<E extends object> {
  private groups = new Map<string, Group<E>>();
  /** Two series of which one is on at a time needn't show the same: a subtitle moves the playhead, and a clip doesn't. */
  private goes = new Map<string, Goes>();
  /** Series and shapes whose clicks change nothing but the control itself. */
  private plain = new Set<string>();
  /** Those of which it is known that one selects something and shows nothing. */
  private silent = new Set<string>();
  /** The series that the page never marks, of which a click was seen to select one: what was selected went off for it. */
  private selects = new Set<string>();
  private effect?: Effect<E>;
  /** The last click, when that had drawn nothing by the time the page stood still. */
  private quiet?: Effect<E>;
  /** Whose box is a menu: a click anywhere outside it closes it. */
  private menus = new Set<string>();
  /** What brought up a box that a click on it once more may not only show (`Box.answers`). */
  private answers = new Set<string>();
  /** The series that open what covers the page, and those of which a choice was seen to leave all as it was selected. */
  private covers = new Set<string>();
  private calm = new Set<string>();
  /** The series of which there were several as one was clicked: a menu that each of them has is about that one. */
  private several = new Set<string>();
  /** The fields somebody wrote in, and when. */
  private written = new Map<E, number>();
  readonly actors = new Set<Actor<E>>();

  constructor(private page: Page<E>) {}

  private group({ family, place = false }: Pick<Piece<E>, "family" | "place">): Group<E> {
    const known = this.groups.get(family);
    if (known) {
      known.place ||= place;
      return known;
    }
    const group: Group<E> = {
      ...{ families: new Set([family]), areas: new Set(), shown: new Set(), ends: new Set() },
      ...{ place, one: false },
    };
    this.groups.set(family, group);
    return group;
  }
  /** One takes the place of the other: from now on they are one group. */
  private join(a: Group<E>, b: Group<E>) {
    a.one = true;
    if (a === b) return;
    for (const family of b.families) {
      a.families.add(family);
      this.groups.set(family, a);
    }
    for (const area of b.areas) a.areas.add(area);
    for (const name of b.shown) a.shown.add(name);
    for (const family of b.ends) a.ends.add(family);
    a.place ||= b.place;
    for (const { choices } of this.actors) {
      const choice = choices.get(b);
      choices.delete(b);
      if (choice && !choices.has(a)) choices.set(a, choice);
    }
  }

  /** The page shows one of these two at a time, whatever each is called. */
  areOne(a: Pick<Piece<E>, "family">, b: Pick<Piece<E>, "family">) {
    this.join(this.group(a), this.group(b));
  }
  /** Clicks on it change only itself, as a step of a drum machine: they wait for nobody and nobody waits for them. */
  isPlain(piece: Pick<Piece<E>, "family" | "shape" | "like">) {
    return this.isIn(this.plain, piece) || this.plain.has(drawnSo(piece));
  }
  private isIn(those: Set<string>, { family, shape }: Pick<Piece<E>, "family" | "shape">) {
    return those.has(family) || (!!shape && those.has(shape));
  }
  /** It is one of those of which only one is on. */
  isOne(piece: Piece<E>) {
    return !this.isPlain(piece) && this.groups.get(piece.family)?.one === true;
  }

  /** The page says that it is where one is, or its clicks have shown it: one is on at a time, with a part of the page. */
  isPlace(piece: Piece<E>) {
    return !!piece.place || (this.isOne(piece) && this.groups.get(piece.family)?.place === true);
  }
  /** A tab it went to isn't on the page any more: somebody else closed the part that has it. */
  isAway({ choices }: Actor<E>) {
    return [...choices.values()].some(
      ({ marked, seen, taken, piece }) =>
        marked && !seen && taken !== undefined && piece.part && !this.page.now(piece.el),
    );
  }

  /**
   * A field that says nothing of what this agent chose: one for everybody, as a playhead or a search is. One that also
   * goes with a thing is about that one again once somebody else chose another.
   */
  isForAll({ choices }: Actor<E>, { name = "" }: Piece<E>) {
    return ![...choices.values()].some(({ piece, taken }) =>
      this.goes.get(piece.family)?.[taken === undefined ? "sets" : "all"].has(name),
    );
  }

  /**
   * One thing's click moves this field and another's leaves it as somebody wrote it, though only one of those is on at a
   * time: it says how none of them is set.
   */
  isShared({ name = "" }: Piece<E>) {
    const stays = (goes?: Goes) => goes?.stays.has(name) && !goes.all.has(name);
    return [...this.groups.values()].some(
      ({ families, shown }) => shown.has(name) && [...families].some((family) => stays(this.goes.get(family))),
    );
  }

  /** Its agent has something new to do: it begins with the page as that is now. */
  begins(actor: Actor<E>) {
    actor.choices.clear();
    actor.came = [];
    actor.box = undefined;
    actor.left.clear();
  }
  /**
   * It is at its steps. `ms`: how long the next one may take to come. None: they are over, or wait for a colleague
   * (`more`). `used`: what this step was on, which says that it is still at the place that shows it.
   */
  goesOn(actor: Actor<E>, now: number, ms: number, looks = false, used?: Piece<E>, more = false) {
    const waited = actor.since !== undefined && now - actor.since > ASKS_MS;
    if (!ms) actor.turn = undefined;
    else if (waited || actor.until < now) actor.turn = now;
    else actor.turn ??= now;
    actor.until = now + ms;
    actor.last = now;
    actor.looks = looks;
    // What it writes is for the one it turned on last, though that showed nothing: nobody turns another one on yet.
    if (!actor.awaits?.list || !used || !this.written.has(used.el)) actor.awaits = undefined;
    actor.since = actor.wants = actor.due = actor.chose = undefined;
    if (!ms && !more) {
      for (const el of actor.wrote) actor.left.add(el);
      actor.wrote.clear();
    }
    // A step that only sets itself can as well be made later.
    if (!ms || !used || this.isPlain(used)) return;
    for (const [group, choice] of actor.choices)
      if (choice.piece.el === used.el || this.leans(group, choice, used)) choice.used = now;
  }

  /** Its step is yet to be made, and it got back for it what others took: it has been waiting all along. */
  getsBack(actor: Actor<E>, now: number, ms: number) {
    const { since = now } = actor;
    this.goesOn(actor, now, ms);
    actor.since = since;
    actor.due = true;
  }

  /** A click that may turn something, or a drag, about to happen. `count`: how often the page changed so far. */
  clicks(by: Actor<E>, piece: Piece<E>, before: Shown<E>, now: number, count: number, how: How = {}) {
    const its = this.groups.get(piece.family);
    const expects = its && !how.dragged && !before.on.has(piece.el) ? this.there(its.areas) : [];
    const late = [...this.written.values()].some((at) => now - at < LATE_MS);
    this.effect = { ...how, late, by, piece, before, at: now, count, expects };
    this.quiet = undefined;
    by.covering = this.covers.has(piece.family) && !how.dragged ? now : undefined;
  }
  /**
   * What this agent goes on with wasn't there at its last click, which had drawn nothing: what came since is that
   * click's doing, and it is to be looked at once more (`settled`).
   */
  resumes(actor: Actor<E>, el: E): boolean {
    const { quiet, effect } = this;
    if (effect || quiet?.by !== actor || quiet.before.controls.has(el)) return false;
    this.effect = { ...quiet, late: true };
    this.quiet = undefined;
    return true;
  }
  /** Somebody writes in this field, or presses a key in it: what it says from then on is no click's doing. */
  writes(el: E, now: number) {
    for (const e of this.written.keys()) if (this.page.now(e) !== e) this.written.delete(e);
    this.written.set(el, now);
  }
  private opensMenu({ menu, name = "" }: Piece<E> | Control) {
    return menu || this.menus.has(name);
  }
  /** Its click brought that up. `menu`: the page calls it one. Of any other box it is learned (`clicked`). */
  opens(actor: Actor<E>, box: Box<E>, menu: boolean) {
    if (menu) this.menus.add(box.by);
    if (box.answers) this.answers.add(box.by);
    if (box.covers) this.covers.add(box.covers);
    actor.box = { ...box };
    actor.covering = undefined;
  }
  /** What this opens closes by itself, so a click on it again only shows that. */
  isMenu(name: string) {
    return this.menus.has(name) && !this.answers.has(name);
  }
  /** The menu it opened, while that is there: what it goes on with is in it. */
  menuOf({ box }: Actor<E>): E | undefined {
    return box && this.menus.has(box.by) && this.page.shows(box.el) ? box.el : undefined;
  }
  /** Any click. One outside another agent's box shows whether that closes it. */
  clicked(by: Actor<E>, el: E, now: number) {
    if (by.box) by.box.outside = undefined;
    for (const { box } of this.actors)
      if (box && box !== by.box && this.page.shows(box.el) && !this.page.contains(box.el, el)) box.outside = now;
  }
  private learnsMenus(now: number) {
    for (const { box } of this.actors) {
      if (!box || box.outside === undefined) continue;
      const one = this.page.now(box.one);
      const closed = !this.page.shows(box.el) && !(one && this.page.shows(one));
      if (!closed && now - box.outside < SILENT_MS) continue;
      if (closed && !box.sets) this.menus.add(box.by);
      else this.menus.delete(box.by);
      if (closed) box.shut = box.outside;
      box.outside = undefined;
    }
  }
  /** The last click that may have turned something is still to be looked at (`settled`). */
  get pending() {
    return !!this.effect;
  }
  /** Something changed on the page. */
  changes(el: E) {
    const { effect } = this;
    if (effect?.expects.some((area) => this.page.contains(area, el))) effect.expects = [];
  }
  /** Those parts of the page that are still there. */
  private there(areas: Iterable<E>) {
    return [...areas].filter((area) => this.page.now(area) === area);
  }
  /** Whether the page is still answering it. Until then nobody can tell what is on. */
  settling(now: number, count: number): boolean {
    const { effect } = this;
    if (!effect) return false;
    if (count !== effect.count) {
      effect.count = count;
      effect.moved = now;
    }
    if (now - effect.at >= SETTLED_MS) return false;
    const { expects, silent } = effect;
    if (expects.length && now - effect.at < EXPECTS_MS && this.there(expects).length === expects.length) return true;
    if (silent === count && now - effect.at < LEARNS_MS) return true;
    return effect.moved === undefined ? now - effect.at < SILENT_MS : now - effect.moved < STILL_MS;
  }

  /**
   * What that click did: what it turned on and off, and the controls it showed or changed, which are returned with what
   * was on where something else is now (`instead`, `sure` when they are of one series). None, and still `pending`, for
   * the first of a series that selected something and showed nothing yet.
   */
  settled(after: Shown<E>, now = Number.POSITIVE_INFINITY): Did<E> | undefined {
    const { effect } = this;
    if (!effect) return;
    const { by, piece, before, dragged, back } = effect;
    const { el } = piece;
    const again: Again<E> = (now, old) => this.page.again?.(now, old) ?? true;
    const [gained, gone] = turned(before, after, again);
    const lost = gone.filter((e) => e !== el);
    const { box } = by;
    if (box?.covers && this.page.contains(box.el, el)) this.calm[lost.length ? "delete" : "add"](box.covers);
    const byHand = (e: E) => (this.written.get(e) ?? Number.NEGATIVE_INFINITY) > effect.at - LATE_MS;
    const shown = differing(before, after, again).filter(
      (e) => e !== el && !gained.includes(e) && !lost.includes(e) && !byHand(e),
    );
    if (gained.length + gone.length && !shown.length && !this.isIn(this.silent, piece)) {
      if (!this.groups.get(piece.family)?.areas.size && now - effect.at < LEARNS_MS) {
        effect.silent = effect.count;
        return;
      }
      this.silent.add(piece.family);
      if (piece.shape) this.silent.add(piece.shape);
    }
    this.effect = undefined;
    const isOneOf = hasSeveral(before, piece);
    if (isOneOf) this.several.add(piece.family);
    // One of a list that is gone with its own click made way for something that is still to come, unless its row went too.
    const isGone = isOneOf && !after.controls.has(el);
    const went = isGone && !!this.page.went?.(by);
    const turns = piece.draws || before.on.has(el) !== after.on.has(el);
    const itself = turns || (said(before, el) !== said(after, el) && (!isGone || went));
    const did: Did<E> = { by, back, piece, before, shown: [...shown, ...gained.filter((e) => e !== el)] };
    // One that is on with it, as a note in the row of its whole track, is its own doing too.
    const alone = !lost.length && did.shown.every((e) => gained.includes(e) && before.controls.has(e));
    if (itself && alone && this.independent(piece, before, after)) {
      // The button that asks whether to delete may be called as those of the rows are.
      this.plain.add(went ? drawnSo(piece) : piece.family);
      if (piece.shape && !went) this.plain.add(piece.shape);
      return did;
    }
    const pieceOf = (e: E): Piece<E> =>
      e === el ? piece : { el: e, ...(after.controls.get(e) ?? before.controls.get(e) ?? piece) };
    // Where it is now: what it clicked, the parts and rows that came on with it, and a thing it added that comes selected.
    const came = gained.filter(
      (e) => e !== el && (after.controls.get(e)?.place || !before.controls.has(e)) && onlyOne(after, e),
    );
    const places = came.filter((e) => after.controls.get(e)?.place);
    const things = came.filter((e) => !places.includes(e) && !SWITCHES.test(pieceOf(e).family));
    const marks = after.on.has(el);
    // With nothing selected before, the one thing it added next to others like it.
    const [added, ...more] = grown(things, before, after);
    const stood =
      this.standsFor(el, [...(marks ? [el] : []), ...things], lost, before) ?? (more.length ? undefined : added);
    const item = stood ?? (marks ? el : undefined);
    const on = [
      ...(marks ? [el] : []),
      ...(places.length < PLACES ? places : []),
      ...(item && item !== el ? [item] : []),
    ];
    // One button in its stead and nothing to fill in, as “Remove” for “Add to cart”: that was all, and it is no place.
    const fresh = did.shown.filter((e) => !before.controls.has(e));
    const became =
      !after.controls.has(el) && fresh.length === 1 && fresh.every((e) => /^button\b/.test(said(after, e) ?? ""));
    // What the page doesn't mark may be selected all the same, unless it is gone with its own click or added something.
    const unsaid = !on.length && !things.length && !dragged && !piece.acts && !became && this.page.now(el);
    const chosen = (unsaid ? [el] : on).map(pieceOf);
    const single = lost.filter((e) => onlyOne(before, e));
    // The button that added a thing takes nobody's place: the thing does.
    const marked = chosen.filter((c) => after.on.has(c.el) && (c.el !== el || item === el));
    /** What was on where one of these is now. */
    const taken = new Set<E>();
    for (const c of marked) {
      const series = (e: E) => before.controls.get(e)?.family ?? "";
      const [kind] = c.family.split(" ");
      const same = single.filter((e) => series(e) === c.family);
      // Of others of its kind only the one next to it: a panel's own buttons go off with it too.
      const other = same.length
        ? undefined
        : this.nearest(
            single.filter(
              (e) => !marked.some(({ family }) => family === series(e)) && series(e).startsWith(`${kind} `),
            ),
            [c.el],
          );
      for (const e of other ? [other] : same) {
        const control = before.controls.get(e);
        if (control) this.join(this.group(c), this.group(control));
        taken.add(e);
        if (c.el === item) did.instead = { el: e, sure: !other };
      }
      // One of a series of which one is on adds nothing: what stood by it as it came on was how it is set.
      for (const { choices } of this.actors)
        for (const choice of choices.values()) if (same.includes(choice.piece.el)) choice.brought = [];
    }
    // One of a series that the page never marks, clicked where something else was selected: it is in that one's place.
    if (unsaid && did.shown.length && !this.opensMenu(piece) && hasSeveral(after, piece))
      for (const e of this.items(single, before)) {
        const control = this.stands(e) && before.controls.get(e);
        if (!control) continue;
        this.join(this.group(piece), this.group(control));
        this.selects.add(piece.family);
        taken.add(e);
      }
    for (const e of single) {
      const control = !taken.has(e) && before.controls.get(e);
      if (control) this.groups.get(control.family)?.ends.add(piece.family);
    }
    const head = item ? pieceOf(item) : (chosen[0] ?? piece);
    const main = this.group(head);
    const areas = this.changed(did.shown, item ?? el, before, effect.late);
    for (const area of areas) main.areas.add(area);
    // What came on with it, as the tab a panel begins with, says something of that panel and not of the whole page.
    for (const c of chosen) {
      const group = this.group(c);
      const own = group === main || group.areas.size ? undefined : this.area(c.el, item ?? el);
      if (own) group.areas.add(own);
    }
    const drawn = [...new Set(areas)].filter((area) => this.draws(area, did.shown, before));
    // Others that fill the same part of the page: whichever was clicked last is in it. One that only moves a playhead
    // there takes no place from what else shows by it, nor does one that adds a thing to those there.
    const left = new Set([...before.controls].flatMap(([e, { name }]) => (after.controls.has(e) ? [] : name)));
    const moved = new Set(
      did.shown.flatMap((e) => {
        const control = after.controls.get(e);
        return control && !this.isShared({ ...control, el: e }) ? control.name : [];
      }),
    );
    const fills = ({ areas: its, shown }: Group<E>) =>
      (drawn.some((area) => its.has(area)) && [...left].some((name) => shown.has(name))) ||
      ([...shown].some((name) => moved.has(name)) && areas.some((area) => its.has(area)));
    if (unsaid)
      for (const other of new Set(this.groups.values())) if (other !== main && fills(other)) this.join(main, other);
    const goes = this.goes.get(head.family) ?? { all: new Set(), sets: new Set(), stays: new Set() };
    this.goes.set(head.family, goes);
    for (const e of did.shown) {
      const { name = "" } = after.controls.get(e) ?? {};
      main.shown.add(name);
      goes.all.add(name);
      if (drawn.some((area) => this.page.contains(area, e))) goes.sets.add(name);
    }
    if (taken.size)
      for (const e of this.written.keys()) {
        const field = !byHand(e) && said(before, e) === said(after, e) && after.controls.get(e);
        if (field) goes.stays.add(field.name);
      }
    main.place ||= did.shown.length > 0;
    /** In a part that it changed in more than one place: how the thing selected now is set. */
    const isSet = (e: E) => areas.some((area, i) => areas.indexOf(area) < i && this.page.contains(area, e));
    for (const actor of this.actors) {
      if (actor === by) continue;
      for (const e of lost) {
        const family = actor.saw.get(e);
        const group = family && this.groups.get(family);
        // Whoever saw on what went off goes on as if it still were.
        if (family && group && !actor.choices.has(group) && (taken.has(e) || before.controls.get(e)?.place))
          actor.choices.set(group, {
            piece: { ...pieceOf(e), family },
            marked: true,
            taken: effect.at,
            seen: true,
            brought: [],
          });
      }
      for (const choice of actor.choices.values()) if (lost.includes(choice.piece.el)) choice.taken = effect.at;
      // The tab that a thing's panel begins with went off with it, which doesn't say what the thing is.
      const known = [...actor.choices.values()].some(
        (choice) =>
          choice.marked && !choice.seen && !choice.piece.part && lost.includes(choice.piece.el) && !this.adds(choice),
      );
      // Of all that came on with its click, what it was at went off and is still there, next to what is on instead.
      const off = known || actor.showed.has(el) ? [] : actor.came.filter((e) => lost.includes(e) && !isSet(e));
      const was = this.nearest(
        off.filter((e) => this.stands(e)),
        item ? [item] : things.length ? things : [el],
      );
      if (was) {
        const others = [...actor.choices];
        actor.choices.clear();
        this.at(actor, pieceOf(was), true).taken = effect.at;
        for (const [group, choice] of others) if (!actor.choices.has(group)) actor.choices.set(group, choice);
        actor.came = [];
      }
      const unmarked = actor.choices.get(main);
      if (unmarked && !unmarked.marked && unmarked.piece.el !== el) unmarked.taken = effect.at;
    }
    main.last = { actor: by, at: effect.at };
    for (const [group, choice] of by.choices) if (lost.includes(choice.piece.el)) by.choices.delete(group);
    if (things.length) by.showed.clear();
    for (const e of did.shown) by.showed.add(e);
    by.came = item && item !== el ? [] : [...by.came.filter((e) => !lost.includes(e)), ...things];
    const its = item && this.group(pieceOf(item));
    for (const c of chosen) {
      // Of one group it is at the thing itself, and not at what came on with it.
      if (c.el !== item && this.group(c) === its) continue;
      // It got its panel back, with the tab a colleague left it at: its own is the one it had there.
      const had = back && c.el !== el ? by.choices.get(this.group(c)) : undefined;
      if (had && !had.seen && this.again(had)) continue;
      const brought = unsaid ? grown(did.shown, before, after) : c.el === el && stood !== el ? things : [];
      this.at(by, c, after.on.has(c.el), brought).used = effect.at;
      by.chose = true;
    }
    // The page drew it again with that click, and that one is on: it is there, and at none it chose before.
    const anew = chosen.length ? undefined : this.page.now(el);
    if (anew && anew !== el && after.on.has(anew) && !this.isPlain(piece)) {
      this.at(by, { ...piece, el: anew }, true).used = effect.at;
      by.chose = true;
    }
    // It turned that off itself.
    if (before.on.has(el) && !after.on.has(el)) by.choices.delete(this.group(piece));
    // What it had turned in the panel of another thing says nothing of this one's, which begins as the page has it.
    if (its && !back)
      for (const [group, { piece: old, taken }] of by.choices) {
        const now = taken !== undefined && group !== its && this.page.now(old.el);
        if (now && this.there(its.areas).some((area) => this.page.contains(area, now))) by.choices.delete(group);
      }
    // What it wrote where all write was for this. A tab only shows something: what else comes on meanwhile, as what a
    // colleague split just now, is no doing of it.
    const does = item ? item !== el : !marks && !this.opensMenu(piece);
    if (piece.acts || dragged || (does && !piece.part)) for (const fields of [by.wrote, by.left]) fields.clear();
    // One that is on now and showed nothing may still be about to, as one the page doesn't mark.
    const quiet = !drawn.length && (unsaid || (item === el && !did.shown.length && this.actors.size > 1));
    const list = unsaid ? undefined : this.page.list?.(by);
    by.awaits = quiet && (unsaid || list) ? { at: effect.at, list } : undefined;
    this.quiet = quiet ? effect : undefined;
    return did;
  }
  /**
   * Of what came on with a click, the thing that is selected now: it stands where one was that went off, while how it
   * is set stands in a panel. None when nothing was selected there, or when it stands with what was clicked.
   */
  private standsFor(el: E, came: E[], lost: E[], before: Shown<E>): E | undefined {
    const items = this.items(lost, before);
    const one = items.length ? this.nearest(came, items) : undefined;
    return one && (one === el || !this.page.contains(this.around(one, items) ?? el, el)) ? one : undefined;
  }
  /** Of what went off the things that were selected, and no part of the page that was open. */
  private items(lost: E[], before: Shown<E>) {
    return lost.filter((e) => {
      const control = before.controls.get(e);
      return !!control && !control.part && this.groups.get(control.family)?.place;
    });
  }
  /** Another of its series was on and stays on, or it is nothing that is on or off: it takes no other's place. */
  private independent(piece: Piece<E>, before: Shown<E>, after: Shown<E>) {
    const { el } = piece;
    if (!before.on.has(el) && !after.on.has(el)) return true;
    return [...before.on].some((e) => e !== el && after.on.has(e) && alike(piece, before.controls.get(e)));
  }
  private at(actor: Actor<E>, piece: Piece<E>, marked: boolean, brought: E[] = []) {
    const group = this.group(piece);
    const choice: Choice<E> = { piece, marked, seen: false, brought };
    actor.choices.delete(group);
    actor.choices.set(group, choice);
    return choice;
  }
  /** The smallest part of the page that holds this one and one of those. */
  private around(e: E, to: E[]): E | null {
    let up: E | null = e;
    while (up && !to.some((other) => up && this.page.contains(up, other))) up = this.page.parent(up);
    return up;
  }
  /** Of these the one that stands nearest to any of those. None when nothing tells. */
  private nearest([first, ...more]: E[], to: E[]): E | undefined {
    if (!first || !more.length) return first;
    let [best, part, ties] = [first, this.around(first, to), 0];
    for (const e of more) {
      const other = this.around(e, to);
      if (other === part) ties++;
      else if (other && (!part || this.page.contains(part, other))) [best, part, ties] = [e, other, 0];
    }
    return ties || !part ? undefined : best;
  }
  /** Still on the page, drawn again or not. */
  private stands(old: E) {
    const el = this.page.now(old);
    return !!el && this.page.shows(el) && (el === old || this.page.again?.(el, old) !== false);
  }
  /** What it brought is there without it, so its click adds one each time: that one is a choice of its own. */
  private adds({ brought }: Choice<E>) {
    return brought.some((e) => this.stands(e));
  }
  /** The last thing this agent chose that the page marked, whoever has it by now. */
  own({ choices }: Actor<E>): E | undefined {
    const mine = [...choices.values()].filter((choice) => choice.marked && !choice.seen && !this.adds(choice));
    const there = mine.map(({ piece }) => ({ el: this.page.now(piece.el), part: piece.part })).filter(({ el }) => el);
    return (there.findLast(({ part }) => !part) ?? there.at(-1))?.el;
  }
  /**
   * Whether another agent chose something since then that this control has changed with before, or of which nobody
   * knows yet what changes with it. What takes away the thing that was selected, as a button that deletes it, selects
   * none. `wrote`: who put there what it holds. What the others chose left it so: of what nobody knows yet only what
   * that one had chosen itself may be what it is about.
   */
  turned(actor: Actor<E>, { family, name = "" }: Piece<E>, since: number, wrote?: { by: Actor<E>; at: number }) {
    const groups = [...this.groups.values()];
    const removes = (families: Set<string>) => groups.some(({ ends }) => [...families].some((one) => ends.has(one)));
    return groups.some(({ last, families, areas, shown }) => {
      if (!last || last.actor === actor || last.at <= since || families.has(family)) return false;
      if (shown.has(name)) return true;
      return !areas.size && !removes(families) && (!wrote || (last.actor === wrote.by && last.at < wrote.at));
    });
  }
  /** It wanted this one, which is on already: it is there too. */
  joins(actor: Actor<E>, piece: Piece<E>) {
    this.at(actor, piece, true);
  }

  /** The parts of the page a click changed, one for each control it showed or changed there. */
  private changed(shown: E[], by: E, before: Shown<E>, late: boolean): E[] {
    const areas = shown.flatMap((e) => this.area(e, by) ?? []);
    if (!late || shown.filter((e) => !before.controls.has(e)).length <= FEW) return areas;
    // Next to what it drew, a value or two that only say something else come of what was written just before.
    return areas.filter((area) => this.draws(area, shown, before));
  }
  /** Whether it drew something in that part or changed several things there, and not only a value or two. */
  private draws(area: E, shown: E[], before: Shown<E>) {
    const those = shown.filter((e) => this.page.contains(area, e));
    return those.length > FEW || those.some((e) => !before.controls.has(e));
  }
  /** The widest part of the page around a control that isn't around the one that shows it, for as long as that is there. */
  private area(el: E, by: E): E | undefined {
    if (this.page.now(by) !== by) return;
    let area: E | undefined;
    for (let up: E | null = el; up && !this.page.contains(up, by); up = this.page.parent(up)) area = up;
    return area;
  }

  /** Whether what a control is about changes with this one of the group, which its agent chose or only saw on. */
  private leans(group: Group<E>, { piece: chosen, seen }: Choice<E>, piece: Piece<E>) {
    const { family, name = "" } = piece;
    if (group.families.has(family)) return false;
    const goes = this.goes.get(chosen.family);
    if (goes?.stays.has(name) && !goes.all.has(name)) return false;
    // What is in a menu is done to what is selected, wherever that menu is, unless each thing has one of its own.
    const isMenu = piece.acts || (this.opensMenu(piece) && !this.several.has(family));
    if (isMenu && !chosen.part && !seen) return true;
    const areas = this.there(group.areas);
    return !areas.length || areas.some((area) => this.page.contains(area, piece.el));
  }

  /**
   * This one of its choices can be had again: another agent turned it off, and it is there. What the page never marks
   * only where clicks on its like were seen to select one.
   */
  private again(choice: Choice<E>): Piece<E> | undefined {
    const { piece, marked, taken } = choice;
    if (taken === undefined || (!marked && !this.selects.has(piece.family))) return;
    if (this.isPlain(piece) || this.adds(choice)) return;
    const el = this.page.now(piece.el);
    if (!el || (TABS.test(piece.family) && this.page.name(el) !== piece.name)) return;
    piece.el = el;
    return this.page.isOn(el) ? undefined : piece;
  }
  /**
   * What to turn on again before this agent's step on a control: the first of its choices that another agent turned
   * off and the control leans on.
   */
  lost(actor: Actor<E>, piece: Piece<E>): Piece<E> | undefined {
    // It has its menu open, which a click on anything else would close.
    const menu = this.menuOf(actor);
    if (menu && this.page.contains(menu, piece.el)) return;
    for (const [group, choice] of actor.choices) {
      if ((choice.seen && !group.place) || this.opensMenu(choice.piece) || !this.leans(group, choice, piece)) continue;
      const its = this.again(choice);
      if (its) return its;
    }
  }
  /**
   * What may hold a control that isn't on the page: the last thing this agent chose that another one turned off.
   * `like`: what held it before, one of several alike whose clicks only show something. Then it is the agent's own of
   * those, or the one it saw on.
   */
  held({ choices }: Actor<E>, like?: Pick<Piece<E>, "family">): Piece<E> | undefined {
    const those = like && this.groups.get(like.family);
    for (const [group, choice] of [...choices].reverse()) {
      if (like ? group !== those : choice.seen || this.opensMenu(choice.piece)) continue;
      const { piece, marked } = choice;
      const el = like && !marked && this.page.now(piece.el);
      const its = el ? { ...piece, el } : this.again(choice);
      if (its) return its;
    }
  }
  /**
   * What may show again what this agent read and isn't on the page now, the likeliest first: the places it was at that
   * another one turned off, and then those that were on as it read. `isPlace`: whether the page says one of them is.
   */
  showed({ choices, saw }: Actor<E>, isPlace: (el: E) => boolean): E[] {
    const its = [...choices.values()].reverse();
    const own = its.flatMap((choice) => (this.opensMenu(choice.piece) ? [] : (this.again(choice)?.el ?? [])));
    const on = [...saw.keys()].flatMap((el) => this.page.now(el) ?? []);
    return [...new Set([...own, ...on.filter((el) => !this.page.isOn(el) && isPlace(el))])];
  }
  /** Whether this agent had that by then, and another one's click took it or closed what it had opened since. */
  lostSince({ choices, box }: Actor<E>, el: E, since: number) {
    const [taken = 0, shut = 0] = [
      [...choices.values()].find(({ piece }) => piece.el === el)?.taken,
      box?.from === el ? box.shut : undefined,
    ];
    return Math.max(taken, shut) > since;
  }

  /**
   * This agent's choice that the page never marked as on, once another agent chose another of its kind: a step on what
   * they show would land on the other's. Nobody but the agent can tell whether clicking it again selects it.
   */
  displaced(actor: Actor<E>, piece: Piece<E>): Piece<E> | undefined {
    for (const [group, its] of actor.choices) {
      const { piece: choice, marked, taken } = its;
      if (marked || taken === undefined || !group.areas.size) continue;
      if (this.isPlain(choice) || this.opensMenu(choice) || !this.leans(group, its, piece)) continue;
      // What another one clicked in a row of its own took nothing from this one.
      if (this.page.isBy?.(piece.el, choice.el, actor)) continue;
      // One that left the page can't be selected again.
      const el = this.page.now(choice.el);
      if (!el) continue;
      choice.el = el;
      return choice;
    }
  }

  /** How long one waits before a click on this takes from an agent the place it is at: its place by now, whoever has it. */
  private takes({ el, family }: Piece<E>, actor: Actor<E>, now: number) {
    const { choices, saw, looks } = actor;
    const those = [...choices].filter(
      ([{ families, ends }, { seen }]) => (families.has(family) || ends.has(family)) && !(looks && seen),
    );
    if (those.length)
      return those.some(([, choice]) => choice.piece.el !== el && this.isAt(actor, choice, now)) ? MOST_MS : 0;
    // Another of a series of which it saw one on: it may lean on that, unless it only looks from here.
    const leans = !looks && [...saw].some(([on, series]) => on !== el && series === family && this.page.isOn(on));
    return leans ? KEEPS_MS : 0;
  }
  /** Its agent is there, as far as the page tells. */
  private has({ piece, marked, taken }: Choice<E>) {
    return marked ? this.page.isOn(piece.el) : taken === undefined;
  }
  /** And it is still using it: its last step was about that, or one just before. */
  private isAt({ last = 0, due }: Actor<E>, choice: Choice<E>, now: number) {
    const { used } = choice;
    return used !== undefined && (due || used >= last || now - used < KEEPS_MS) && this.has(choice);
  }

  /**
   * This agent was shown the page. What it saw on is where it is, until it chooses. Another's menu is that one's, and
   * so is a thing another one selected.
   */
  shows(actor: Actor<E>, { on, controls }: Shown<E>) {
    actor.saw.clear();
    const theirs = [...this.actors].flatMap((other) =>
      other === actor
        ? []
        : [...other.choices.values()].flatMap((c) => (c.seen || c.taken !== undefined ? [] : c.piece.el)),
    );
    for (const el of on) {
      const control = controls.get(el);
      if (control && !this.opensMenu(control) && (control.place || !theirs.includes(el)))
        actor.saw.set(el, control.family);
    }
    for (const [group, { seen }] of actor.choices) if (seen) actor.choices.delete(group);
  }

  /**
   * Whether this agent's step waits for others in the middle of theirs, whose place it would take, whose menu it would
   * close or whose field it would write over. Whoever came first is next, and nobody waits for one that waits for it.
   * Of two that each have what the other one needs, the one that has waited longer goes on.
   */
  waits(actor: Actor<E>, piece: Piece<E>, action: "click" | "write", now: number): boolean {
    this.learnsMenus(now);
    // Nobody else goes on until its menu closes.
    const own = this.menuOf(actor);
    if (own && this.page.contains(own, piece.el)) return false;
    const { since = now } = actor;
    const place: Actor<E>["wants"] & object = {
      ...{ of: actor, at: now },
      ...(action === "write" ? { field: piece.el } : { group: this.groups.get(piece.family) }),
    };
    if (this.yields(actor, piece, place, now)) {
      actor.since = since;
      return true;
    }
    const isNext = ({ since: theirs = now, wants }: Actor<E>) =>
      theirs < since && asks(wants, now) && (place.field ?? place.group) === (wants?.field ?? wants?.group ?? 0);
    const of = [...this.actors].find((other) => {
      if (other === actor) return false;
      const keeps = this.keeps(other, piece, action, now);
      if (this.isBehind(other, actor, now) && !(keeps && (other.since ?? now) < since)) return false;
      return now - since < (isNext(other) ? MOST_MS : keeps);
    });
    if (!of) return false;
    actor.since = since;
    actor.wants = { ...place, of };
    return true;
  }
  /** How long another one's step on this waits for this agent. */
  private keeps(actor: Actor<E>, piece: Piece<E>, action: "click" | "write", now: number): number {
    const { box, covering = -SETTLED_MS, awaits, choices } = actor;
    if (action === "write" && this.isUsing(actor, piece, now)) return MOST_MS;
    if (actor.until <= now) return 0;
    if (now - covering < SETTLED_MS) return MOST_MS;
    // It may be the one box for all that are drawn like what opened it.
    const isAlike = !!box?.like && box.like === piece.like && !box.sets;
    const moves = isAlike && this.page.mayTake?.(piece.el, box.el, box.from) !== false;
    const open = box && (moves || this.menus.has(box.by)) && this.page.shows(box.el) ? box.el : undefined;
    if (open && !this.page.contains(open, piece.el)) return MOST_MS;
    if (action === "write" || this.isPlain(piece)) return 0;
    const isAwaited = !!awaits && now - awaits.at < BRINGS_MS;
    if (isAwaited && (!awaits.list || this.page.contains(awaits.list, piece.el))) return MOST_MS;
    const covers = this.covers.has(piece.family) && !this.calm.has(piece.family);
    if (covers && [...choices.values()].some((c) => !c.seen && this.isAt(actor, c, now))) return MOST_MS;
    return this.takes(piece, actor, now);
  }
  /** It goes on waiting, though something covers the page and nobody can ask for what is under it. */
  stillWaits({ wants }: Actor<E>, now: number) {
    if (wants) wants.at = now;
  }
  /** Whether this one waits for that one, or for one that does. */
  private isBehind({ wants }: Actor<E>, actor: Actor<E>, now: number, left = this.actors.size): boolean {
    if (!wants || !asks(wants, now) || !left) return false;
    return wants.of === actor || this.isBehind(wants.of, actor, now, left - 1);
  }
  /**
   * A field for all is set for what its agent does next: where a title goes, what a search is to find. One that has to
   * wait before that writes it again if somebody else needs it meanwhile (`isForAll`).
   */
  private isUsing(actor: Actor<E>, piece: Piece<E>, now: number) {
    const { wrote, until, wants, choices } = actor;
    if (!wrote.has(piece.el)) return false;
    if (this.isForAll(actor, piece)) return until > now && !asks(wants, now);
    // One that lost what the field is about writes there again only once it has that back.
    const lost = [...choices.values()].some(
      (c) => c.taken !== undefined && this.goes.get(c.piece.family)?.all.has(piece.name ?? ""),
    );
    return !lost && (until > now || asks(wants, now));
  }
  /**
   * It has had its turn and is about to go on to its next thing, while others wait for it: now they lose the least by
   * it, and so does it. Of several at work in one place each gives way to one that has waited that long for it.
   */
  private yields(actor: Actor<E>, piece: Piece<E>, { field, group }: Partial<Actor<E>["wants"] & object>, now: number) {
    const { turn = now, since = now } = actor;
    const at = group && actor.choices.get(group);
    const next = field
      ? !actor.chose && !actor.wrote.has(field) && this.isForAll(actor, piece)
      : !!at && at.piece.el !== piece.el && this.page.now(at.piece.el) !== piece.el && this.has(at);
    if (!next || now - since >= YIELDS_MS) return false;
    const isDue = ({ wants, since: from = now }: Actor<E>) => {
      if (!wants || !asks(wants, now)) return false;
      const its = wants.group && actor.choices.get(wants.group);
      const long = now - from >= TURN_MS;
      return wants.of === actor ? long || now - turn >= TURN_MS : long && !!its && this.has(its);
    };
    if (![...this.actors].some(isDue)) return false;
    actor.until = now;
    return true;
  }
}

/** One called so and drawn so. */
const drawnSo = ({ family, like }: { family: string; like?: string }) => `${family} in ${like}`;
/** It waits, and asked just now. */
const asks = <E>(wants: Actor<E>["wants"], now: number) => !!wants && now - wants.at < ASKS_MS;
const said = <E>({ controls }: Shown<E>, el: E) => {
  const control = controls.get(el);
  return control && `${control.name}${control.holds}`;
};
const alike = (a: Pick<Control, "family" | "shape">, b?: Control) =>
  a.family === b?.family || (!!a.shape && a.shape === b?.shape);
const hasSeveral = <E>({ controls }: Shown<E>, { family }: Pick<Control, "family">) =>
  [...controls.values()].filter((control) => control.family === family).length > 1;
/** Whether no other of its series is on. Of several that are, each is data, as the notes of a tune, and no place. */
function onlyOne<E>({ on, controls }: Shown<E>, el: E) {
  const own = controls.get(el);
  return !!own && ![...on].some((e) => e !== el && alike(own, controls.get(e)));
}
/** Of what a click showed, those that weren't there and stand with others of their series that were: it added them. */
function grown<E>(shown: E[], before: Shown<E>, after: Shown<E>): E[] {
  const stay = new Set([...before.controls].flatMap(([e, { family }]) => (after.controls.has(e) ? family : [])));
  return shown.filter((e) => !before.controls.has(e) && stay.has(after.controls.get(e)?.family ?? ""));
}
type Says<E> = (el: E) => string | undefined;
type Again<E> = (now: E, old: E) => boolean;
function byName<E>(els: E[], says: Says<E>) {
  const all = new Map<string, E[]>();
  for (const el of els) {
    const name = says(el) ?? "";
    const same = all.get(name);
    if (same) same.push(el);
    else all.set(name, [el]);
  }
  return all;
}
/**
 * Those of `some` that have no like among `others`: a control drawn again is another element and the same one. With
 * more alike than there were, the page tells which ones they are (`pair`), and if it can't, the first ones.
 */
function without<E>(some: E[], others: E[], says: Says<E>, said: Says<E>, pair: Again<E>) {
  const were = byName(others, said);
  const like = new Set<E>();
  for (const [name, all] of byName(some, says)) {
    const left = new Set(all);
    const olds = were.get(name) ?? [];
    let unsaid = olds.length;
    for (const other of olds) {
      const [one, more] = olds.length < all.length ? [...left].filter((el) => pair(el, other)) : [];
      if (!one || more) continue;
      left.delete(one);
      like.add(one);
      unsaid--;
    }
    for (const el of [...left].slice(0, unsaid)) like.add(el);
  }
  return some.filter((el) => !like.has(el));
}
/** What came on and what went off. */
function turned<E>(before: Shown<E>, after: Shown<E>, again: Again<E>): [gained: E[], lost: E[]] {
  const on = [...after.on].filter((e) => !before.on.has(e));
  const off = [...before.on].filter((e) => !after.on.has(e));
  const was: Says<E> = (el) => before.controls.get(el)?.name;
  const is: Says<E> = (el) => after.controls.get(el)?.name;
  // One that is still there and went off has no like: it is itself.
  const drawn = (els: E[], there: Map<E, Control>) => els.filter((el) => !there.has(el));
  const [came, left] = [drawn(on, before.controls), drawn(off, after.controls)];
  const fresh = without(came, left, is, was, again);
  const gone = without(left, came, was, is, (old, now) => again(now, old));
  return [
    on.filter((el) => !came.includes(el) || fresh.includes(el)),
    off.filter((el) => !left.includes(el) || gone.includes(el)),
  ];
}
/** The controls that weren't there before, or that say something else. */
function differing<E>(before: Shown<E>, after: Shown<E>, again: Again<E>): E[] {
  const fresh = [...after.controls.keys()].filter((el) => said(before, el) !== said(after, el));
  const gone = [...before.controls.keys()].filter((el) => !after.controls.has(el));
  return without(
    fresh,
    gone,
    (el) => said(after, el),
    (el) => said(before, el),
    again,
  );
}
