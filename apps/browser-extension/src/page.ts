import {
  type BrowserAction,
  type BrowserCommand,
  type BrowserRisk,
  COLLEAGUES,
  PAGE_KEYS,
  ranges,
  seriesOf,
} from "@agenteschat/adapters/browser-device";
import { keyboardLine, noteName, readBars } from "@agenteschat/adapters/browser-music";
import type { Side } from "@agenteschat/adapters/browser-script";
import { Band } from "./band";
import { type Gesture, pageCursor } from "./cursor";
import {
  buttonsFor,
  CONTROLS,
  clean,
  clicks,
  dialogFor,
  fill,
  fits,
  focused,
  focusOn,
  formFor,
  HIDES,
  holdsWords,
  isBoth,
  isNamed,
  LISTED,
  type Look,
  linkFor,
  look,
  loose,
  NAMES,
  named,
  OWN_PAGE,
  type Place,
  present,
  rendered,
  roots,
  SECRET,
  samePage,
  standing,
  takes,
  trigger,
  under,
} from "./dom";
import { drag, elementAt, type Point, pointOn } from "./drag";
import { cellIn, type Drawing, Drawings, FLASH_MS, hearsAt, holds, middleOf } from "./drawings";
import { choose, finger, keyed, optionOf, press, pressEscape, slide } from "./events";
import { drawFace } from "./face";
import { keysOf } from "./keyboard";
import { isLong, type Listed, listed } from "./listing";
import { mark, passages, startOf } from "./passage";
import { beside, drawnAgain, type Entry, entryOf, fingerprint, mayBe, placed } from "./redrawn";
import { controlRisk } from "./risk";
import {
  allOf,
  headingOver,
  isOther,
  ROWS,
  type Row,
  rowIn,
  rowOf,
  saidIn,
  wordsAround,
  wordsBy,
  wordsIn,
} from "./rows";
import { controlKey, controlOf, counted, type Learned, mapLines, ofInterface, type SiteMap, wayTo } from "./site-map";
import { type Actor, type Control, familyOf, newActor, type Piece, type Shown, Stage } from "./stage";
import { mayTake, type Picked, Whose } from "./whose";
import {
  append,
  caretIn,
  endOf as endIn,
  isText,
  lineOf,
  linesAround,
  nearestTo,
  placeOf,
  placesOf,
  rewrite,
  textOf,
} from "./writing";

type Marks = Extract<BrowserCommand, { action: "mark" }>;
type Rewrites = Extract<BrowserCommand, { action: "replace" }>;
type OnControl = Exclude<Extract<BrowserCommand, { ref: string }>, Marks | Rewrites>;
type Reviewed = { risk?: BrowserRisk; link?: string };
/** Where on a control: one of its edges, or the point of the window that says which control it is. */
type Spot = { side?: Side; at?: Point };
/**
 * One action on one control. It acts at once, unless the page shows a critical consequence or a way out of the site and
 * nobody `reviewed` that: then it answers `needs` and keeps the control for the go-ahead that may come (`held`).
 */
type Act = {
  kind: "do";
  command: OnControl | Marks | Rewrites;
  on?: string;
  among?: string;
  spot?: Spot;
  /** Where a drag ends: by the words of a control or of the page, by a handle, or a point. */
  to?: Spot & { on?: string; among?: string; ref?: string };
  /** How far the window was scrolled in the picture its points are of. */
  scrolled?: Point;
  /** The pixels of its agent's last picture to one of the window's. */
  scale?: number;
  /** The same each time this one step is tried, and what `held` names later. */
  step: string;
  /** What the plan's next step names. "": nothing. None: that step isn't written yet. */
  after?: string;
  /** Steps that wait behind it, and for how long the next one may take to come. 0: it was the last. */
  behind?: number;
  rest?: number;
  /** All that is left of them only looks at the page. */
  looks?: boolean;
  /** Only look. */
  dry?: boolean;
  /** One like it wasn't there a moment ago: not there either, it isn't waited for. */
  once?: boolean;
  /** Its handle is of the list that was just made of what a name can mean (`controls`), and not one its agent was told. */
  listed?: boolean;
  /** Its agent waited for the others, and one is still at its piece: what changes the page for them waits. */
  hold?: boolean;
  /** The call of its agent's it is of. */
  plan?: string;
  held?: string;
  reviewed?: Reviewed;
  /** Those right behind it, for the same visit. */
  next?: Behind[];
  /** It is one of those: only what does no more than set what it is, and what can be done now. */
  follows?: boolean;
  /** How the switch stood when a click left it so: once more, unless it has turned since. */
  stood?: boolean;
};
export type Behind = Pick<Act, "command" | "on" | "among" | "after" | "behind" | "rest" | "looks">;
/** A step still to come, by what names its control. */
export type Coming = { action: BrowserAction; on?: string; among?: string; ref?: string; text?: string };
/** An agent that comes to the page. `from`: the first number free for a control's handle. */
export type Newcomer = { handle: string; name: string; face: number[]; color: string; from: number };
export type PageTask = {
  origin: string;
  handle: string;
  /** The turn of its agent's it is of. */
  run?: string;
} & (
  | { kind: "show"; takeOver: string; seats: Newcomer[] }
  | { kind: "hide" | "check" | "dismiss" }
  /**
   * Its colleagues are what it waits for now, unless its last step opened a part of the page: then `text` says which.
   * `some`: only those it names, whatever it opened.
   */
  | { kind: "waits"; some?: boolean }
  /** Before and `over`, after a picture of the page. */
  | { kind: "snap"; over: boolean }
  /** The list of those this can be done to. */
  | { kind: "controls"; action: BrowserAction }
  | { kind: "wrongs" }
  /** Answers once the page has answered what was done to it. `passed`: how long that is waited for already. */
  | { kind: "still"; passed: number }
  /** The page in at most `room` characters: whole, or what changed since this agent last saw it. */
  | Read
  /** The same for several agents, looked at once: how each of them reads it, in this order. */
  | { kind: "reads"; seats: { handle: string; room: number }[]; known?: SiteMap }
  | { kind: "has"; words: string }
  /** The first of these that isn't sure to be done as the page is now, or that shows its agent something (`first`). */
  | { kind: "ahead"; steps: Coming[] }
  /** `start`: where its piece begins, before its first action. The window stays where the person left it. */
  | { kind: "say"; words?: string; ref?: string; on?: string; among?: string; start?: boolean }
  /**
   * Bars for the instrument on the page (`words`), or a tempo alone for what is being played. `piece`: the request they
   * are of. `band`: the handles of those it went to.
   */
  | { kind: "play"; piece: string; band: string[]; words?: string; tempo?: number; beats?: number }
  /** Its agent plays no more of what it wrote. */
  | { kind: "quiet" }
  | { kind: "scroll"; pixels: number }
  | Act
);
/** `going`: steps of this agent are still being done. */
type Read = { kind: "read"; room: number; changes?: boolean; going?: boolean; known?: SiteMap };
export type PageResult =
  | {
      ok: true;
      text: string;
      /** Nothing was done yet: where it leads and what it risks. */
      needs?: Reviewed & { ref: string; beside?: string };
      /** Not there now. `text` says what to answer when it doesn't come. */
      missing?: boolean;
      /** The name is that of one in a closed part of the page: no other is meant by it. */
      kept?: boolean;
      /** Others of its series are here: it is a name of this page's own, and no other is meant by it. */
      series?: boolean;
      /** Another agent is in the middle of its steps there, or the page is still answering the last one. */
      waiting?: boolean;
      /** Nothing was done: what the next step names decides this one, and it isn't known yet (`after`). */
      asks?: boolean;
      /** Nothing had to be done: it is so already. */
      already?: boolean;
      /** It was clicked and stays as it was. */
      stuck?: boolean;
      /** What came of the steps behind it that were done in the same visit, from the first on. */
      also?: Pick<Good, "text" | "already" | "stuck">[];
      /** The first number free for a new ref. */
      next?: number;
      /** What clicks on this page turned out to open, since this was last told. */
      learned?: Learned[];
      /** Of `reads`: each one's, with the first number free for a new ref of its own. */
      reads?: { text: string; next: number }[];
      /** How many things on the page say they are loading (of an action: just before it). */
      busy?: number;
      /** How many say that something is wrong. */
      wrong?: number;
      /** Of `ahead`: which of the steps has to be seen done. -1: none. */
      first?: number;
      /** Of `snap`: the window as the picture shows it, and the pixels the screen has for one of its own. */
      view?: { width: number; height: number; ratio: number; scrolled: Point };
    }
  | { ok: false; text: string; unnamed?: boolean };

type Found = { ref: string; entry: Entry };
/** A switch as it stood before a click on it, and what it is alike to. */
type Clicked = { entry: Entry; stood: boolean; like: string };
/** A step that was done. `clicked`: the switch that hasn't turned yet. */
type Done = { task: Act; result: Good; clicked?: Clicked };
type Seen = { href: string; controls: Map<string, string>; text: string[]; drawings: string[]; instrument?: string };
/** The cells of each drawing that held something as it was shown to an agent. */
type Drew = Map<HTMLElement, Set<string>>;
/** The step an agent is at, for as long as it takes. */
type Step = {
  id: string;
  from: number;
  /** What was clicked to get to its control, and when: what another agent turned off, or what holds it. */
  tried: Map<HTMLElement, number>;
  found?: Found;
  /** The control of its name, as its visit found it for all its steps at once. */
  known?: HTMLElement;
  /** The row that says which one of its name was found, as that was then. */
  row?: Pick<Row, "box" | "text">;
  /** All it does is set what it is. */
  sets?: boolean;
  clicked?: Clicked;
  /** The list it opened to choose in, by its name, with what opens it and how often that was clicked. */
  list?: string;
  opener?: HTMLElement;
  opens?: number;
  /** The setting it was given, whose values the page has a button for each of. */
  picks?: string;
  /** What covers the page, since when that was there and since when it was nobody's, and the one it closed. */
  over?: { el: HTMLElement; at: number; free: number };
  uncovered?: HTMLElement;
  /** Its own menu, closed to write again what somebody else had moved, and when. */
  closed?: { menu: HTMLElement; by: Entry; at: number };
  /** The part that holds the tab its agent was at was closed. */
  away?: boolean;
};
/** One agent on this page: its own cursor, handles and memory of what it saw. */
type Seat = {
  name: string;
  cursor: ReturnType<typeof pageCursor>;
  face: HTMLCanvasElement;
  /** Its place among the others (`stage.ts`). */
  actor: Actor<HTMLElement>;
  refs: Map<string, Entry>;
  ids: WeakMap<HTMLElement, string>;
  next: number;
  /** The rows of the controls that were listed for whoever tells what its last name means, by their handles. */
  listed?: Map<string, Pick<Row, "box" | "text">>;
  seen?: Seen;
  /** What each field held as it was last shown, until this agent does something itself or has waited for others. */
  saw: Map<HTMLElement, { name: string; holds: string }>;
  waited?: boolean;
  /** Where its piece of the request begins. */
  home?: Entry;
  /** What it used last, and when. `just`: it was told by that name and nothing more. */
  last?: { entry: Entry; name: string; at: number; just?: string };
  /** The openers of the site's map it was told about. */
  told: Set<string>;
  /** When it was last shown the page. */
  looked: number;
  drew: Drew;
  /** The page as it was shown while steps of its were still being done: its next call is written with that in view. */
  ahead?: { at: number; page: Shown<HTMLElement>; drew: Drew };
  /** The turn and the call its last step was of, and when that turn began here. */
  run?: string;
  plan?: string;
  began: number;
  /** The words by which it last told one from several, in the steps it is at. */
  among?: string;
  /** The value it is on its way to give a control, which the page may draw again meanwhile. */
  sets?: { el: HTMLElement; name: string; text: string };
  /**
   * What it wrote in each field, or found there as it was to write it, and the key it pressed then. `stood`: what the
   * field said for it, and `again` how often it was written once more as that was moved.
   */
  puts: WeakMap<HTMLElement, { text: string; key?: string; stood?: string; again?: number }>;
  /** The lines it put in a text since it was last shown the page. */
  lines: Set<string>;
  /**
   * What it put in a field for all and had yet to use when somebody else wrote there, or in one of a thing (`of`) when
   * somebody else selected another, with what that `held` then: it writes that again first.
   */
  over: Map<HTMLElement, { entry: Entry; text: string; key?: string; of?: Picked; held?: string }>;
  held?: Found & { id: string; picks?: string };
  step?: Step;
  /** Its last click: the words that told what it was on, and the names of all there was right before. */
  click?: { among?: string; names: Set<string> };
  /** The last thing it clicked that opens and folds, and what that said before the click. */
  folds?: { el: HTMLElement; was: string; at: number };
};
/** What an agent clicked, with the menus and the controls there were before. */
type Click = {
  by: Actor<HTMLElement>;
  opener: Entry;
  at: number;
  layers: Set<HTMLElement>;
  names: Set<string>;
  /** It brought nothing new yet. `quiet`: and nothing that was there changed. */
  silent?: boolean;
  quiet?: boolean;
};
type PageState = {
  chip: HTMLElement;
  shadow: ShadowRoot;
  faces: HTMLElement;
  names: HTMLElement;
  seats: Map<string, Seat>;
  /** How often anything on the page changed, and how often something that says what a control is or holds. */
  changes: number;
  moves: number;
  /** The last thing an agent did to the page, with what said it was loading just before that. First, that it came to it. */
  did: { at: number; busy: number; typed: boolean };
  /** When something last changed that doesn't change by itself all the time, as a playhead or a clock does. */
  moved: number;
  stage: Stage<HTMLElement>;
  whose: Whose;
  /** Switches alike to these turn as they are clicked. */
  turns: Set<string>;
  /** The last click on each control, by its name: a page may draw it again. */
  clicks: Map<string, { el: HTMLElement; seat: Seat; at: number }>;
  /** The last click, until the page has answered it. */
  clicked?: Click;
  /** The last one that was answered, and the page before it. */
  turned?: { at: number; before: Shown<HTMLElement>["controls"] };
  /** What opens or turns on under one name and closes or turns off under another: the one name by the other. */
  flips: Map<string, string>;
  /** Those of the last moments that were answered, the last first. */
  recent: Click[];
  /** The parts of the page that were put out of use since it is shared, wherever in it they are. */
  aside: Set<Element>;
  /** Those of them that are so with nothing over them. */
  hidden: Set<Element>;
  /** What showed each control that wasn't there, by the control's name. */
  inside: Map<string, Entry>;
  /** What opens each control the page keeps in a closed part. Null: more than one does. */
  closed: Map<string, Entry | null>;
  /** Who wrote in each field last, when and what. */
  wrote: WeakMap<HTMLElement, { seat: Seat; at: number; text?: string }>;
  /** How to know a control that was clicked, or that was on, after the page drew it again. */
  entries: WeakMap<HTMLElement, Entry>;
  drawings: Drawings<Seat>;
  /** Those that play the page's instrument, and its keys by their notes as they last stood (`at`). */
  band: Band<Seat>;
  keys?: { notes: Map<number, HTMLElement>; at: string };
  /** One of them was told that the page may have no sound yet. */
  hushed?: true;
  known?: SiteMap;
  learned: Learned[];
  /** Who moved the page last: with others at work the window doesn't jump from one to the other. */
  scrolled?: { seat: Seat; at: number };
  /** Who has something in hand. The page has one pointer, so nobody else touches anything until it is let go. */
  carries?: Seat;
  /** Who marked words of the page and has yet to use them: until then a press by anybody else would lose the marks. */
  marked?: { seat: Seat; until: number };
  /** Ends the time the cursors are out of sight for a picture. */
  veiled?: number;
  /** When the page last began to give way to another. */
  leaves: number;
  /** The look at the page a step is being weighed with: what the stage asks meanwhile is seen in it too. */
  look?: Look;
  dispose: () => void;
};
const world = globalThis as typeof globalThis & { agentesTab?: PageState };
type Good = Extract<PageResult, { ok: true }>;
const success = (text: string, more: Partial<Good> = {}): Good => ({ ok: true, text, ...more });
const reject = (text: string): PageResult => ({ ok: false, text });
const waiting = () => success("", { waiting: true });
const missing = (text: string, more: Partial<Good> = {}) => success(text, { missing: true, ...more });
const stale = () => reject("The tab or control changed. Read the page again.");
const replaced = () =>
  reject(
    "That control isn't there any more. If a menu or a panel held it, open that and name the control, in the same call.",
  );
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The page's address for what is on it. A hash that isn't a route is only where it keeps its state or its place. */
const here = () => samePage(location.href);

const busy = () =>
  document.querySelectorAll('[aria-busy="true"],[role="progressbar"]:not([aria-valuenow])').length +
  (document.readyState === "loading" ? 1 : 0);

const wrongs = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="alert"],[aria-invalid="true"],:user-invalid')).filter(
    (el) => rendered(el) && (el.matches("input,textarea,select") || !!el.textContent?.trim()),
  ).length;

const STATES = ["aria-expanded", "aria-pressed", "aria-selected", "aria-checked"];
const isOn = (el: HTMLElement) =>
  STATES.some((a) => el.getAttribute(a) === "true") ||
  !["false", null].includes(el.getAttribute("aria-current")) ||
  (el instanceof HTMLInputElement && el.type === "radio" && el.checked);
/** The same of a switch, however its page says it. */
const isSet = (el: HTMLElement) => isOn(el) || (el instanceof HTMLInputElement && el.checked);
const expanded = (el: HTMLElement) => el.getAttribute("aria-expanded") === "true";
const written = (el: HTMLElement) => el.matches("input,textarea,select") || el.isContentEditable;
/** What a field holds, a long text to its end: `holds` is cut to a line. */
const heldIn = (page: Look, el: HTMLElement) => (isText(el) ? ` = ${JSON.stringify(textOf(el))}` : page.holds(el));
const plain = (name: string) => clean(name).toLowerCase();
const say = (name: string) => `“${name.slice(0, 80)}”`;

/** What says what a control is or holds. A page that plays changes its styles and texts all the time. */
const TELLING = [
  ...[...STATES, "aria-current", "aria-hidden", "aria-disabled", "aria-label", "aria-valuenow"],
  ...["data-state", "disabled", "hidden", "value", "checked", "open", "inert"],
];

/** What the page does this long after the last thing an agent did, it does by itself. */
const OWN_MS = 1_500;
/** So soon after an agent's act the page goes nowhere but because of that. */
const AT_ONCE_MS = 100;
/** It moves by itself all the time in a way it did so this often. */
const OFTEN = 3;
/** A sort of change: what changes, and on what kind of element. */
function sortOf({ type, attributeName, target }: MutationRecord) {
  const el = target instanceof Element ? target : target.parentElement;
  return `${type} ${attributeName ?? ""} ${el?.localName} ${el?.classList[0] ?? ""}`;
}

/** The one button in the corner of the page, for however many agents are on it. */
function sharedPage(takeOver: string): PageState {
  const chip = document.createElement("div");
  chip.style.cssText =
    "all:initial!important; position:fixed!important; bottom:16px!important; right:16px!important; z-index:2147483647!important; display:block!important; color-scheme:light dark!important";
  const shadow = chip.attachShadow({ mode: "closed" });
  const button = document.createElement("button");
  button.type = "button";
  button.style.cssText =
    "display:flex;gap:8px;align-items:center;max-width:85vw;overflow-wrap:anywhere;flex-wrap:wrap;border:1px solid color-mix(in srgb,CanvasText 14%,transparent);border-radius:14px 14px 14px 4px;background:Canvas;color:CanvasText;padding:8px 12px;box-shadow:0 6px 22px #0002,0 1px 3px #0001;font:500 13px/20px system-ui;cursor:pointer";
  const faces = document.createElement("span");
  faces.style.cssText = "display:flex;gap:4px";
  const names = document.createElement("bdi");
  names.style.opacity = "0.75";
  const take = document.createElement("strong");
  take.textContent = takeOver;
  button.append(faces, names, take);
  shadow.append(button);
  /** How often each sort of change came with nobody doing anything. */
  const own = new Map<string, number>();
  const observer = new MutationObserver((records) => {
    state.changes++;
    const now = performance.now();
    const isOwn = (record: MutationRecord) => (own.get(sortOf(record)) ?? 0) >= OFTEN;
    if (now - state.did.at > OWN_MS)
      for (const sort of new Set(records.slice(0, 50).map(sortOf))) own.set(sort, (own.get(sort) ?? 0) + 1);
    else if (!records.every(isOwn)) state.moved = now;
    state.whose.changes(records, isOwn);
  });
  const moved = () => state.moves++;
  const leaves = () => {
    state.leaves = performance.now();
  };
  /**
   * To another page, as after an agent's click. It hears nothing of the address bar, and its person's click is no news.
   * What comes right as an agent clicks is of that click, though its person's hand was on the page just before.
   */
  const goes = ({ userInitiated, destination, downloadRequest }: NavigateEvent) => {
    const isTheirs = navigator.userActivation.isActive && performance.now() - state.did.at > AT_ONCE_MS;
    if (!userInitiated && !isTheirs && !destination.sameDocument && downloadRequest === null)
      void chrome.runtime.sendMessage({ type: "goes" }).catch(() => {});
  };
  const telling = new MutationObserver((records) => {
    const drawn = (nodes: NodeList) => Array.from(nodes).some((node) => node instanceof Element);
    const those = records.filter((r) => r.type === "attributes" || drawn(r.addedNodes) || drawn(r.removedNodes));
    if (those.length) moved();
    for (const { target, attributeName } of those) {
      if (target instanceof HTMLElement) state.stage.changes(target);
      if (target instanceof Element && (attributeName === "inert" || attributeName === "aria-hidden"))
        state.aside[target.matches(ASIDE) ? "add" : "delete"](target);
    }
  });
  const dispose = () => {
    if (world.agentesTab === state) delete world.agentesTab;
    window.removeEventListener("pagehide", dispose);
    window.removeEventListener("beforeunload", leaves);
    window.navigation?.removeEventListener("navigate", goes);
    for (const event of ["input", "change"]) document.removeEventListener(event, moved, true);
    observer.disconnect();
    telling.disconnect();
    state.band.stop();
    for (const seat of state.seats.values()) seat.cursor.remove();
    chip.remove();
  };
  const state: PageState = {
    chip,
    shadow,
    faces,
    names,
    seats: new Map(),
    changes: 0,
    moves: 0,
    did: { at: performance.now(), busy: 0, typed: false },
    moved: 0,
    leaves: 0,
    stage: new Stage<HTMLElement>({
      isOn,
      shows: (el) => el.isConnected && present(el),
      contains: (outer, inner) => outer.contains(inner),
      parent: (el) => el.parentElement,
      went: (actor) => state.whose.went(actor),
      list: (actor) => state.whose.awaits(actor),
      isBy: (el, clicked, actor) => state.whose.isBy(state.look ?? look(), el, clicked, actor),
      mayTake,
      now: (el) => {
        const page = state.look ?? look();
        const entry = state.entries.get(el);
        if (el.isConnected && entry?.kind !== "tab") return el;
        const one = entry && drawnAgain(page, entry);
        if (!entry || !one) return;
        if (!state.entries.has(one)) state.entries.set(one, { ...entry, element: one });
        return one;
      },
      name: (el) => {
        const page = state.look ?? look();
        return controlKey(page.kind(el), page.label(el));
      },
      again: mayBe,
    }),
    whose: new Whose(),
    turns: new Set(),
    clicks: new Map(),
    flips: new Map(),
    recent: [],
    aside: new Set(),
    hidden: new Set(),
    inside: new Map(),
    closed: new Map(),
    wrote: new WeakMap(),
    entries: new WeakMap(),
    drawings: new Drawings(),
    band: new Band<Seat>(
      {
        reach: ({ cursor }, keys, ms) => cursor.leap(onKeys(state, keys), ms),
        strike: ({ cursor }, keys) => cursor.presses(onKeys(state, keys)),
        key: (note, down) => {
          const key = state.keys?.notes.get(note);
          if (key?.isConnected) finger(key, down);
        },
        near: (note) =>
          [0, 12, -12, 24, -24, 36, -36].map((by) => note + by).find((there) => state.keys?.notes.has(there)),
        beat: ({ cursor }) => cursor.bob(),
        rest: ({ cursor }) => cursor.played(),
      },
      {
        now: () => performance.now(),
        at: (time, then) => {
          const timer = setTimeout(then, time - performance.now());
          return () => clearTimeout(timer);
        },
      },
    ),
    learned: [],
    dispose,
  };
  button.addEventListener("click", (event) => {
    const [handle] = state.seats.keys();
    if (!event.isTrusted || world.agentesTab !== state) return;
    dispose();
    void chrome.runtime.sendMessage({ type: "takeOver", handle }).catch(() => {});
  });
  document.documentElement.append(chip);
  observer.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  telling.observe(document, { childList: true, subtree: true, attributeFilter: TELLING });
  for (const event of ["input", "change"]) document.addEventListener(event, moved, true);
  // A document restored from the back/forward cache must not retain its previous indicator or controls.
  window.addEventListener("pagehide", dispose, { once: true });
  window.addEventListener("beforeunload", leaves);
  window.navigation?.addEventListener("navigate", goes);
  world.agentesTab = state;
  return state;
}

function drawChip({ seats, faces, names }: PageState) {
  const all = [...seats.values()];
  faces.replaceChildren(...all.slice(0, 4).map((seat) => seat.face));
  const [first, ...others] = all;
  names.textContent = `${first?.name ?? ""}${others.length ? ` +${others.length}` : ""}`;
}

/**
 * Runs only in the top frame’s isolated world, with no script from the agent. All this ever tells the worker by itself is
 * that the person took over (`takeOver`) and that the page goes to another one (`goes`).
 * References point to actual nodes in this document, never a CSS selector. What an action checks and what it does are
 * one uninterrupted piece, so agents that share the page never see each other's half-done one.
 */
export async function onPage(task: PageTask): Promise<PageResult> {
  const result = await answer(task);
  const learned = world.agentesTab?.learned.splice(0);
  return result.ok && learned?.length ? { ...result, learned } : result;
}
async function answer(task: PageTask): Promise<PageResult> {
  if (window !== window.top || location.origin !== task.origin || !/^https?:$/.test(location.protocol)) return stale();
  if (task.kind === "show") return sit(task);
  const state = world.agentesTab;
  const seat = state?.seats.get(task.handle);
  if (!state || !seat) return stale();
  if (task.kind === "hide") {
    state.band.leaves(seat);
    state.seats.delete(task.handle);
    state.stage.actors.delete(seat.actor);
    seat.cursor.remove();
    if (state.seats.size) drawChip(state);
    else state.dispose();
    return success("");
  }
  if (task.kind === "dismiss") {
    seat.cursor.clear();
    seat.held = undefined;
    return success("");
  }
  if (!state.chip.isConnected) return reject("The sharing indicator disappeared. Stop and share again.");
  if (task.run !== seat.run) {
    [seat.run, seat.began] = [task.run, performance.now()];
    state.stage.begins(seat.actor);
    seat.over.clear();
  }
  switch (task.kind) {
    case "check":
      return success(document.title.slice(0, 160));
    case "wrongs":
      return success("", { wrong: wrongs() });
    case "still": {
      const from = performance.now() - task.passed;
      return patiently(state, seat, () => still(state, seat, from));
    }
    case "ahead":
      return success("", { first: unsure(state, seat, task.steps) });
    case "say":
      return speak(state, seat, task);
    case "play":
      return plays(state, seat, task);
    case "quiet":
      return success(state.band.leaves(seat) ? "You stopped playing." : "You had nothing left to play.");
    case "waits":
      return patiently(state, seat, () => {
        if (state.stage.settling(performance.now(), state.moves)) return waiting();
        const page = look();
        digest(state, page);
        const brought = unseen(state, seat, page);
        // What it does after that it wrote for the page as the others leave it.
        seat.waited = true;
        if (!brought || task.some) void seat.cursor.hold(null, "wait");
        return success(brought ?? "");
      });
    case "snap":
      return snap(state, task.over);
    case "scroll":
      void seat.cursor.travel(null, task.pixels < 0 ? "up" : "down");
      window.scrollBy({ top: task.pixels, behavior: "instant" });
      return success(`Scrolled to ${Math.round(window.scrollY)}.`);
    case "has":
      return patiently(state, seat, () => (says(task.words) ? success("") : missing("")));
    case "controls": {
      const page = look();
      const menu = menuAt(state, seat);
      const fitting = [...page.controls((el) => fits(task.action, el) && (!menu || menu.contains(el)))].slice(
        0,
        LISTED,
      );
      const all = [...lines(seat, page, fitting)];
      seat.listed = new Map(
        all.flatMap(([ref]) => {
          const box = rowIn(page, seat.refs.get(ref)?.element ?? document.body);
          return box ? [[ref, { box, text: box.textContent }] as const] : [];
        }),
      );
      return success(
        all
          .map(([, line]) => line)
          .join("\n")
          .slice(0, 20_000),
        { next: seat.next },
      );
    }
    case "read":
      await drawn(state);
      return read(state, seat, look(), task);
    case "reads": {
      await drawn(state);
      const page = look();
      const reads = task.seats.map(({ handle, room }) => {
        const one = state.seats.get(handle);
        const said = one && read(state, one, page, { kind: "read", room, known: task.known });
        return { text: said?.ok ? said.text : "", next: one?.next ?? 1 };
      });
      return success("", { reads });
    }
    case "do":
      return visit(state, seat, task);
  }
}

function sit(task: Extract<PageTask, { kind: "show" }>): PageResult {
  if (document.querySelector(OWN_PAGE)) return reject("This is agentes.chat itself, where only people act.");
  const old = world.agentesTab;
  if (old && !old.chip.isConnected) old.dispose();
  const state = world.agentesTab ?? sharedPage(task.takeOver);
  for (const { handle, name, face: rows, color, from } of task.seats) {
    // The page moved without a new document: what the agent knows of it stays.
    if (state.seats.has(handle)) continue;
    const face = drawFace(rows, 24);
    const called = name.slice(0, 32);
    const actor = newActor<HTMLElement>();
    state.stage.actors.add(actor);
    state.seats.set(handle, {
      name: called,
      cursor: pageCursor(state.shadow, called, face, color, state.seats.size),
      face,
      actor,
      refs: new Map(),
      ids: new WeakMap(),
      saw: new Map(),
      looked: 0,
      began: 0,
      drew: new Map(),
      told: new Set(),
      over: new Map(),
      puts: new WeakMap(),
      lines: new Set(),
      next: from,
    });
  }
  drawChip(state);
  return success(document.title.slice(0, 160));
}

/** How long its cursor stays where it points for the others, before it goes on. */
const POINTS_MS = 280;
/** Its words at its cursor, which first goes to the control they are about. */
async function speak(
  state: PageState,
  seat: Seat,
  { words, ref, on, among, start }: Extract<PageTask, { kind: "say" }>,
): Promise<PageResult> {
  const page = look();
  const cell = cellOf(state, { on, among });
  const at = cell && middleOf(cell.drawing, cell.cell);
  if (at) {
    await seat.cursor.travel(at, "read");
    if (words) seat.cursor.say(words);
    if (!document.hidden) await pause(POINTS_MS);
    return success(`${on} @ ${cell.drawing.name}`);
  }
  const entry = ref ? seat.refs.get(ref) : undefined;
  const found = on ? named(page, "click", on) : [entry && drawnAgain(page, entry)];
  const [el] = among ? meant({ ...seat }, page, found as HTMLElement[], on ?? "", among) : found;
  if (start) seat.home = el && placed(page, el);
  if (el && start) void seat.cursor.skim([el]);
  else if (el) {
    reveal(state, seat, el);
    await seat.cursor.travel(el, "read");
  }
  if (words) seat.cursor.say(words);
  if (el && !start && !document.hidden) await pause(POINTS_MS);
  return success(el ? page.label(el) : "");
}

/** Where fingers are on these keys: low on a white one, where no black one lies over it. */
const onKeys = ({ keys }: PageState, notes: number[]): Point[] =>
  notes.flatMap((note) => {
    const { left, top, width, height } = keys?.notes.get(note)?.getBoundingClientRect() ?? {};
    return left === undefined || !width || !height ? [] : [[left + width / 2, (top ?? 0) + height * 0.74] as const];
  });
/** The page's instrument, by its notes. `all`: its controls, when they were just looked up. */
function instrument(state: PageState, page?: Look, all?: HTMLElement[]) {
  const places = (notes: Map<number, HTMLElement>) =>
    [...notes.values()]
      .filter((_, i, { length }) => !i || i === length - 1)
      .map((key) => {
        const { left, top, width, height } = key.getBoundingClientRect();
        return [key.isConnected, left, top, width, height].join();
      })
      .join(" ");
  if (!all && state.keys && places(state.keys.notes) === state.keys.at) return state.keys.notes;
  const now = page ?? look();
  const notes = keysOf(
    (all ?? now.all()).map((el) => ({ el, name: now.label(el) })),
    (el) => el.getBoundingClientRect(),
  );
  // Drawn again while somebody plays, its keys go on under the same notes.
  if (notes || !state.band.playing()) state.keys = notes && { notes, at: places(notes) };
  return notes;
}
/** How an agent plays it. Told where the page is, for no other has any use for it. */
const HOW = `Play it in time, and begin with the call itself: any word before it is heard as silence.
tempo 120 4/4
play: C4 E4 G4:2 | C4+E4+G4:3 -
play: F#4:1.5 A4:.5 G4:2 | C4:4
play 1: C2:2 G2:2 | C2:4
play all: R2:2 V2 X3
The tempo ends with the beats of a bar (90 3/4 for three), and | parts bars. A note lasts 1 beat, or as many as after its :, + is together and - is silence. A line goes on where your last one ended, or begins at the bar it names: what is in the same bar sounds together, as two hands do. play all goes on under every bar there is, as who goes along with a tune does, without knowing it: R, T, V and S with an octave are the root, third, fifth and seventh of the chord that the page hears in that bar's notes, and X is all of it.
What you write plays by itself: all on one request begin together, and a later request is a new piece that follows without a gap. tempo alone changes the speed of what is being played, and stop playing ends your part.`;
function musicLine({ band }: PageState): string {
  const now = band.playing();
  if (!now) return "";
  const { bar, last, tempo, players } = now;
  return `Being played now: bar ${bar} of ${last} at tempo ${tempo}, by ${players.map(({ name }) => name).join(", ")}.`;
}
/** A browser keeps a page silent until its person has clicked on it, and what the agents do there is no such click. */
const HUSHED =
  " This page may be silent for the person, who hasn't clicked on it yet: ask for one click anywhere on it, in your reply.";
/** What its agent wrote for the instrument. The band plays it by itself from there on (`band.ts`). */
function plays(
  state: PageState,
  seat: Seat,
  { piece, band, words, tempo, beats }: Extract<PageTask, { kind: "play" }>,
): PageResult {
  if (!words) {
    const now = tempo && state.band.pace(piece, tempo);
    if (!now) return reject("Nothing is being played here. A control of the page is set with set NAME = VALUE.");
    return success(
      now === tempo
        ? `Everybody goes on at tempo ${tempo} from the next bar on.`
        : `A colleague on this request made it tempo ${now} already, for all of you.`,
    );
  }
  const notes = instrument(state);
  if (!notes)
    return reject("There is no keyboard on this page whose keys are controls, so nothing can be played in time.");
  const line = readBars(words, beats);
  if (typeof line === "string") return reject(line);
  const beyond = new Set<number>();
  const bars = line.bars.map((bar) =>
    bar.flatMap(({ keys, ...press }) => {
      const there = keys.filter((key) => notes.has(key) || !beyond.add(key));
      return there.length || press.tones ? [{ ...press, keys: there }] : [];
    }),
  );
  const all = band.flatMap((handle) => state.seats.get(handle) ?? []);
  const { from, to, next, over } = state.band.write(seat, { ...line, piece, band: all, bars, tempo, beats });
  const these = `Bars “${line.all ? "all" : from === to ? from : `${from}-${to}`}”`;
  if (over) return success(`${these} came too late: this piece is over already.`);
  if (!line.all && to < next)
    return success(`${these} came too late: bar ${next} of this piece is being played already.`);
  const left = beyond.size ? ` The keyboard has no ${[...beyond].map(noteName).join(", ")}: left out.` : "";
  const hushed = !state.hushed && navigator.userActivation?.hasBeenActive === false;
  if (hushed) state.hushed = true;
  const long = line.all ? ", again and again to the end of the piece" : "";
  return success(`${these} play by themselves${long}, in time with the others.${left}${hushed ? HUSHED : ""}`);
}

/** The cursors come back by then, whatever became of the picture. */
const PICTURE_MS = 1_500;
/** On the screen as the page is now: a picture takes what was drawn last. A window behind others draws nothing. */
const painted = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 100);
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
/** No cursor is in a picture of the page, and each stays where it was. */
async function snap(state: PageState, over: boolean): Promise<PageResult> {
  const veil = (on: boolean) => {
    for (const { cursor } of state.seats.values()) cursor.veil(on);
  };
  clearTimeout(state.veiled);
  veil(!over);
  if (!over) state.veiled = window.setTimeout(veil, PICTURE_MS, false);
  const page = look();
  const blocked = roots().some((root) =>
    Array.from(
      root.querySelectorAll<HTMLElement>(`${SECRET},iframe,frame,fencedframe,object,embed,input,textarea,select`),
    ).some((el) => rendered(el) && (!el.matches("input,textarea,select") || page.sensitive(el))),
  );
  if (blocked) {
    veil(false);
    return reject("This page has private or embedded fields. Ask the person to take over.");
  }
  if (!over) await painted();
  const [width, height, ratio] = [innerWidth, innerHeight, devicePixelRatio];
  return success("", { view: { width, height, ratio, scrolled: [scrollX, scrollY] } });
}

/** Whether the page shows what a step waits for. “Published” isn't there while it says “Unpublished”. */
function says(text: string) {
  const page = look();
  const has = (said: string) => holdsWords(said, text, true);
  return has(page.pageText(200_000)) || [...page.controls()].some((el) => has(page.label(el)));
}

/** How long one visit waits for what isn't there or isn't its turn, before the worker sends the step again. */
const VISIT_MS = 240;
/**
 * Tries again as the page changes. In a tab nobody sees timers are slow: there it tries once, and the worker, whose
 * own aren't, asks again.
 */
async function patiently(
  state: PageState,
  seat: Seat,
  attempt: () => PageResult | Promise<PageResult>,
  once = document.hidden,
) {
  const end = performance.now() + (once ? 0 : VISIT_MS);
  let result = await attempt();
  let looked = performance.now();
  let { changes } = state;
  while (result.ok && (result.missing || result.waiting) && performance.now() < end) {
    await pause(result.waiting ? 8 : 24);
    if (world.agentesTab !== state || ![...state.seats.values()].includes(seat)) return stale();
    // Styles alone can show a control, which the count of changes doesn't tell.
    if (!result.waiting && state.changes === changes && performance.now() - looked < 200) continue;
    looked = performance.now();
    changes = state.changes;
    result = await attempt();
  }
  return result.ok && (result.missing || result.waiting) ? { ...result, busy: busy() } : result;
}

/** The page answered what was done to it once it changed and then stayed still for this long. */
const STILL_MS = 80;
/** One that changes nothing has this long to begin. What typing changes besides its field comes at once. */
const BEGINS_MS = 220;
const TYPED_MS = 50;
/** Nobody waits longer than this: for a page that keeps moving, one that loads, and one where others are at work too. */
const MOST_MS = { moves: 1_200, loads: 2_500, shared: 300 };
/** Others of this page's agents are at work on it: it won't stay still. */
const crowded = ({ seats }: PageState, seat: Seat, now: number) =>
  [...seats.values()].some((other) => other !== seat && !!other.last && now - other.last.at < 2_000);
/** Whether the page has answered what was last done to it, looked at since `from`. */
async function still(state: PageState, seat: Seat, from: number): Promise<PageResult> {
  const { did, moved } = state;
  const now = performance.now();
  // What opens or folds says itself that it did. All that moves until then is others' work, or the page's own.
  const { el, was, at } = seat.folds ?? {};
  if (el?.isConnected && el.getAttribute("aria-expanded") === was && now - (at ?? 0) < MOST_MS.moves) return waiting();
  const answered = moved >= did.at;
  const loads = busy() > did.busy;
  const enough = answered ? STILL_MS : did.typed ? TYPED_MS : BEGINS_MS;
  const shared = crowded(state, seat, now);
  if (loads || now - (answered ? moved : did.at) < enough) {
    const most = shared ? (answered && !loads ? STILL_MS : MOST_MS.shared) : loads ? MOST_MS.loads : MOST_MS.moves;
    if (now - from < most) return waiting();
  }
  // Work the page still has to do comes first: a busy one answers a click late.
  if (!shared && !document.hidden) await new Promise((resolve) => requestIdleCallback(resolve, { timeout: 200 }));
  return success("");
}

/** A control as the page's stage knows it. */
const PLACES = `[role="tab"],[role="option"],[role="treeitem"],[role="row"],[role="gridcell"],[role="menuitemradio"],[aria-selected],[aria-expanded],[aria-current]`;
/**
 * What only shows something, by the page's own word: it folds, opens or is where one is. Of any other button nobody can
 * tell: one click more on “Add title”, to get to the panel that came with a title, adds another title.
 */
const SHOWS = `summary,a[href]:not([href=""],[href="#"],[href^="javascript:" i]),[aria-expanded],[aria-haspopup],[aria-controls],[popovertarget],${PLACES}`;
const openerOf = (page: Look, el: HTMLElement): Entry => ({ ...placed(page, el), shows: el.matches(SHOWS) });
/** A tab is one of its own list: two parts of a page may each have one that is called “Text”. */
function listOf(page: Look, el: HTMLElement): string {
  const list = el.matches('[role="tab"]') && el.closest<HTMLElement>('[role="tablist"]');
  return list ? ` in ${page.label(list).replace(/\d+/g, "#")}` : "";
}
function describe(page: Look, el: HTMLElement): Control {
  const [kind, label] = [page.kind(el), page.label(el)];
  const series = /(\p{L}+)[\s.:#-]+\d+$/u.exec(label)?.[1];
  return {
    family: familyOf(kind, label) + listOf(page, el),
    // A step of one instrument is like that of another, drawn the same.
    ...(series ? { shape: `${kind} ${series} # ${el.classList[0] ?? ""}` } : {}),
    // “Pattern A”, “Page 2”: where one is, though the page only says that it is pressed.
    place: el.matches(PLACES) || (el.hasAttribute("aria-pressed") && /(^|\s)(\p{Lu}|\d{1,2})$/u.test(label)),
    part: el.matches('summary,[role="tab"],[aria-expanded]'),
    menu: el.matches('[aria-haspopup]:not([aria-haspopup="false"])'),
    acts: kind === "menuitem",
    name: controlKey(kind, label),
    holds: page.holds(el),
  };
}
const drawnAs = (el: Element | null) => `${el?.localName}.${el?.classList[0] ?? ""}`;
const pieceOf = (page: Look, el: HTMLElement) => ({
  ...{ el, ...describe(page, el) },
  like: `${drawnAs(el)} in ${drawnAs(el.parentElement)}`,
});

/** There to choose from. Any other layer may be what the page says to what was done, as that an invitation was sent. */
const MENUS = '[role="menu"],[role="listbox"]';
const LAYERS = `${MENUS},[role="dialog"],[role="alertdialog"],dialog[open],[popover]`;
const allLayers = () => Array.from(document.querySelectorAll<HTMLElement>(LAYERS));
const layers = () => allLayers().filter(rendered);
const ASIDE = '[inert],[aria-hidden="true"]';
const TOP_ASIDE = 'body > [inert],body > [aria-hidden="true"]';
/** The parts that are out of use. Around a line the page still has to say, that is all beside it and not the page itself. */
function asides({ aside }: PageState): Element[] {
  for (const el of aside) if (!el.isConnected) aside.delete(el);
  return [...new Set([...document.querySelectorAll(TOP_ASIDE), ...aside])];
}
/** What keeps everything under it from being used until it closes, as many a menu does. It may still be coming into sight. */
function cover(state: PageState): HTMLElement | undefined {
  const aside = asides(state);
  if (!aside.length) return;
  const isTop = aside.some((el) => el.parentElement === document.body);
  return allLayers().find(
    (el) => !el.closest(HIDES) && (el.checkVisibility?.() ?? rendered(el)) && (isTop || isAlone(el, aside)),
  );
}
/** All that is beside it on the page was put aside, or has a part that was. */
function isAlone(el: HTMLElement, aside: Element[]) {
  for (let up: Element | null = el; up && up !== document.body; up = up.parentElement)
    for (const other of up.parentElement?.children ?? [])
      if (other !== up && !aside.some((part) => other.contains(part)) && other.getBoundingClientRect().height)
        return false;
  return true;
}
/** The parts of the page that only such a cover keeps from being used. Many a page puts them aside before it draws that. */
function covered(state: PageState): Element[] {
  const aside = asides(state);
  if (!state.stage.pending && !cover(state)) state.hidden = new Set(aside);
  return aside.filter((el) => !state.hidden.has(el));
}
/** All the controls there are now, and which are on. Under a menu everything is as it was. */
function shown(state: PageState, page: Look): Shown<HTMLElement> {
  const under = covered(state);
  const whole = under.length ? look(false, under) : page;
  const controls = new Map(whole.all().map((el) => [el, describe(whole, el)]));
  return { controls, on: new Set([...controls.keys()].filter(isOn)) };
}
/** The one box these all came in, apart from what showed them. */
function boxOf([first, ...others]: HTMLElement[], opener: HTMLElement): HTMLElement | undefined {
  let box: HTMLElement | null | undefined = first;
  while (box && !others.every((el) => box?.contains(el))) box = box.parentElement;
  return box && !box.contains(opener) ? box : undefined;
}

/** What came with a click says something itself. A menu has no words but those on what it holds. */
function hasWords(page: Look, box: HTMLElement, was: Shown<HTMLElement>["controls"]) {
  let all = box;
  for (let up = box.parentElement; up && up !== document.body; up = up.parentElement) {
    if (Array.from(up.querySelectorAll<HTMLElement>(CONTROLS)).some((el) => was.has(el))) break;
    all = up;
  }
  return !!page.plainText(all, 1, `,${NAMES}`);
}

/** Once the page answered a click: where that leaves each agent, and what the click opens. */
function digest(state: PageState, page: Look) {
  if (state.stage.pending) settle(state, page);
  late(state, page);
}
function settle(state: PageState, page: Look) {
  const after = shown(state, page);
  const did = state.stage.settled(after, performance.now());
  if (state.stage.pending) return;
  const { clicked, recent } = state;
  state.clicked = undefined;
  // What came with a click on a drawing says nothing of which cell of it that was.
  if (!did || !clicked || did.piece.draws) return;
  const { opener, names } = clicked;
  // It may have moved what was written only just before it, too.
  const holds = ({ controls }: Shown<HTMLElement>, el: HTMLElement) => controls.get(el)?.holds;
  for (const el of [...state.seats.values()].flatMap(({ actor }) => [...actor.wrote]))
    if ((state.wrote.get(el)?.at ?? 0) < clicked.at && holds(did.before, el) !== holds(after, el))
      keeps(state, page, el, did.back ? undefined : did.by);
  const now = drawnAgain(page, opener) ?? did.piece.el;
  state.turned = { at: clicked.at, before: did.before.controls };
  const [was, is] = [opener.label, page.label(now)].map(plain);
  if (was && is && was !== is && now.matches("[aria-expanded],[aria-pressed]")) state.flips.set(was, is).set(is, was);
  const closed = did.before.on.has(did.piece.el) && !isOn(now);
  const instead = did.instead && whatWasOn(state, page, did.instead);
  const nameOf = (el: HTMLElement) => after.controls.get(el)?.name ?? "";
  const there = new Set([...after.controls.values()].map(({ name }) => name));
  if (closed || instead) {
    const gone = [...names].filter((key) => !there.has(key)).map((key) => plain(controlOf(key)[1]));
    for (const name of gone) {
      const known = state.inside.get(name);
      // What went away as it closed is in it as much as what comes when it opens. And what went away as something else
      // was selected is what the one that was on before showed, if nothing is known to open it.
      if (closed) state.inside.set(name, { ...opener, shows: true });
      else if (instead && !known?.shows) state.inside.set(name, instead);
    }
  }
  const layer = layers().find((el) => !clicked.layers.has(el) && did.shown.some((control) => el.contains(control)));
  const held = did.shown.filter((el) => layer?.contains(el));
  const others = did.shown.filter((el) => !held.includes(el));
  // What its own click made of what it wrote is no colleague's doing. One that brings a menu makes nothing of it.
  const its = layer ? undefined : [...state.seats.values()].find(({ actor }) => actor === did.by);
  for (const el of its?.actor.wrote ?? []) if (holds(did.before, el) !== holds(after, el)) stands(its as Seat, el);
  if (layer) brings(state, page, clickFor(state, page, layer, held, [clicked, ...recent]) ?? clicked, layer, held);
  // Many a menu is a plain box, which only a click outside it tells from a panel that stays.
  const by = keyOf(opener);
  const fresh = others.filter((el) => !did.before.controls.has(el) && nameOf(el) !== by);
  const [one, box] = [fresh[0], boxOf(fresh, did.piece.el)];
  // Many a button says that it opens something only once it did. One that comes on with the one part it brought opens
  // that: what adds something changes the page in several places.
  opener.shows ||= now.matches(SHOWS) || (isOn(now) && !!box);
  if (box && one && !layer) {
    state.entries.set(one, placed(page, one));
    // A tab's part makes way for another's, and never for a click elsewhere as a menu does.
    const sets = isOn(now) && !now.matches("summary,[aria-expanded]");
    const answers = hasWords(page, box, did.before.controls);
    const from = { from: did.piece.el, by, like: did.piece.like };
    state.stage.opens(did.by, { el: box, one, ...from, closed: expanded(now), sets, answers }, false);
  }
  const brought = opened(state, clicked, others.map(nameOf));
  // What is there now came with this click, and not with one before it.
  for (const click of recent) {
    for (const name of there) click.names.add(name);
    for (const el of layers()) click.layers.add(el);
  }
  clicked.silent = !brought && !held.length;
  clicked.quiet = clicked.silent && !did.shown.length;
  recent.unshift(clicked);
}
/** Many a menu comes into sight only once the page had answered its click, and by then others may have clicked too. */
function late(state: PageState, page: Look) {
  const since = performance.now() - ANSWERS_MS;
  state.recent = state.recent.filter(({ at }) => at > since);
  const { recent, stage } = state;
  if (!recent.length) return;
  const known = (el: HTMLElement) => [...stage.actors].some(({ box }) => box?.el === el);
  const layer = layers().find((el) => recent.some((click) => !click.layers.has(el)) && !known(el));
  if (!layer) return;
  const held = page.all().filter((el) => layer.contains(el));
  const click = clickFor(state, page, layer, held, recent) ?? recent.find(({ quiet }) => quiet);
  if (click) brings(state, page, click, layer, held);
}
/** The one of these clicks that brought this menu, as far as it is known what opens it or the page says so. */
function clickFor({ inside }: PageState, page: Look, layer: HTMLElement, held: HTMLElement[], clicks: Click[]) {
  const by = document.getElementById(layer.getAttribute("aria-labelledby") ?? "");
  const all = by && look(true);
  const says = all && controlKey(all.kind(by), all.label(by));
  const openers = held.flatMap((el) => inside.get(plain(page.label(el))) ?? []);
  const series = openers.map(({ kind, label }) => familyOf(kind, label));
  const ways = [
    ({ opener }: Click) => keyOf(opener) === says,
    ({ opener }: Click) => openers.map(keyOf).includes(keyOf(opener)),
    ({ opener: { kind, label } }: Click) => series.includes(familyOf(kind, label)),
  ];
  for (const way of ways) {
    const click = clicks.find(way);
    if (click) return click;
  }
}
/** This is of that click: its agent goes on in there. To get to what a menu holds it is clicked again. */
function brings(state: PageState, page: Look, click: Click, layer: HTMLElement, held: HTMLElement[]) {
  const [one] = held;
  if (!one) return;
  const { by, opener } = click;
  const answers = !layer.matches(MENUS);
  opener.shows ||= !answers;
  state.entries.set(one, placed(page, one));
  const covers = cover(state) && familyOf(opener.kind, opener.label);
  const box = { el: layer, one, from: opener.element, by: keyOf(opener), closed: true, covers, answers };
  state.stage.opens(by, box, true);
  opened(
    state,
    click,
    held.map((el) => controlKey(page.kind(el), page.label(el))),
  );
  click.silent = click.quiet = false;
}
/** What was on until something else came on: a click on it shows again what it showed, unless its click adds something. */
function whatWasOn({ entries }: PageState, page: Look, { el, sure }: { el: HTMLElement; sure: boolean }) {
  const entry = entries.get(el) ?? (el.isConnected ? { ...placed(page, el), shows: true } : undefined);
  if (entry && sure) entry.shows = true;
  return entry?.shows ? entry : undefined;
}
/** An answer that takes longer is somebody else's, or the page's own. */
const ANSWERS_MS = 2_000;
/** And as long as this from a page that doesn't say that it is at work on one. */
const BRINGS_MS = 700;
/** Of these names those that weren't there before a click are what it opens. False: none. */
function opened(state: PageState, { opener, names }: Click, now: string[]): boolean {
  const fresh = [...new Set(now)].filter((name) => !names.has(name));
  for (const name of fresh) {
    const key = plain(controlOf(name)[1]);
    const known = state.inside.get(key);
    // What only shows it is the better way to it, for as long as that is there.
    if (opener.shows || !known?.shows || !drawnAgain(look(), known)) state.inside.set(key, opener);
  }
  if (ofInterface(opener.kind, opener.label)) {
    const opens = counted(fresh.filter((name) => ofInterface(...controlOf(name))));
    // Many at once are another page, or data.
    if (opens.length && opens.length <= 80)
      state.learned.push({ by: keyOf(opener), opens, ...(opener.shows ? {} : { adds: true }) });
  }
  return fresh.length > 0;
}

/** Something is about to be done to the page. */
const doing = (state: PageState, typed = false) => {
  state.did = { at: performance.now(), busy: busy(), typed };
};
/** A hand is about to come down on a control: what tells afterwards what that did. */
function touches(
  state: PageState,
  seat: Seat,
  page: Look,
  el: HTMLElement,
  how: { dragged?: boolean; back?: boolean } = {},
  piece: Piece<HTMLElement> = pieceOf(page, el),
) {
  // What it wrote for this is there after all.
  for (const [field, { of, held }] of seat.over)
    if (of && field.isConnected && page.holds(field) === held) seat.over.delete(field);
  if (!state.stage.isPlain(piece)) {
    const [before, opener, now] = [shown(state, page), openerOf(page, el), performance.now()];
    const names = new Set([...before.controls.values()].map(({ name }) => name));
    state.stage.clicks(seat.actor, piece, before, now, state.moves, how);
    if (!piece.draws) state.whose.clicks(seat.actor, page, el, before.controls, names);
    leftBehind(state, page);
    state.clicked = { by: seat.actor, opener, names, at: now, layers: new Set(layers()) };
    seat.click = { among: seat.among, names: new Set(names) };
    state.entries.set(el, opener);
  } else state.whose.touches(seat.actor, el);
  const was = el.getAttribute("aria-expanded");
  seat.folds = was === null ? undefined : { el, was, at: performance.now() };
  state.clicks.set(piece.name ?? "", { el, seat, at: performance.now() });
  state.stage.clicked(seat.actor, el, performance.now());
  doing(state);
}
/** `at`: where, when it isn't in its middle. */
function clickOn(state: PageState, seat: Seat, page: Look, el: HTMLElement, count = 1, at?: Point) {
  touches(state, seat, page, el);
  const on = at && elementAt(at, state.chip);
  press(el, 1, at, on);
  // The first of two clicks can redraw the control: there is nothing left to click then.
  if (count === 2 && (on ?? el).isConnected) press(el, 2, at, on);
}

function refFor(seat: Seat, page: Look, el: HTMLElement, place?: Place) {
  let ref = seat.ids.get(el);
  if (!ref) {
    ref = `e${seat.next++}`;
    seat.ids.set(el, ref);
  }
  const was = seat.refs.get(ref);
  seat.refs.set(ref, { ...entryOf(page, el, place ?? was?.place), told: was?.told, row: was?.row });
  return ref;
}
/** Its agent is told of these handles: from here on each stands for the control in the row that it is in now. */
function isTold(seat: Seat, page: Look, refs: Iterable<string>) {
  for (const ref of refs) {
    const entry = seat.refs.get(ref);
    if (entry) entry.row = rowOf(page, entry.element);
  }
}
/** Whether this one stands in another row than the one its agent was told of. */
function isMoved(seat: Seat, page: Look, entry: Entry, el: HTMLElement) {
  const like = () =>
    [...seat.refs.values()].flatMap((one) =>
      one !== entry && one.row && keyOf(one) === keyOf(entry) ? [[one.element, one.row] as const] : [],
    );
  return !!entry.row && isOther(page, el, entry.row, like);
}
/** Why a handle stands for nothing now: the control has another row than the one its agent was told of. */
function elsewhere(seat: Seat, page: Look, ref = "", at?: HTMLElement): string | undefined {
  const entry = HANDLE.test(ref) ? seat.refs.get(ref) : undefined;
  const el = at ?? (entry && drawnAgain(page, entry));
  if (!entry || !el || !isMoved(seat, page, entry, el)) return;
  return `The list changed since you read it: ${ref} stands by ${say(wordsBy(page, el))} now. Nothing was done. Name the one you mean with @ and words of its row.`;
}
/** The handle, as it goes to the agent with these words by it. */
function tell(seat: Seat, page: Look, el: HTMLElement, words = "", place?: Place) {
  const ref = refFor(seat, page, el, place);
  const entry = seat.refs.get(ref);
  if (entry && words && entry.told?.[0] !== words) entry.told = [words, ...(entry.told ?? [])].slice(0, 4);
  return ref;
}
const keyOf = ({ kind, label }: Entry) => controlKey(kind, label);

/** A control the page drew again keeps the handle the agent knows. `called`: just those of these names. */
function keepHandles(seat: Seat, page: Look, called?: HTMLElement[]) {
  const names = called && new Set(called.map((el) => controlKey(page.kind(el), page.label(el))));
  for (const [ref, was] of seat.refs) {
    if (was.element.isConnected || (names && !names.has(keyOf(was)))) continue;
    if (page.namesakes(was.kind, was.label).every((el) => seat.ids.has(el))) continue;
    const el = drawnAgain(page, was);
    if (el && !seat.ids.has(el)) seat.ids.set(el, ref);
  }
}

/** What it saw before it waited for the others says nothing of the page as they left it. What it sees after that does. */
function looksAgain(seat: Seat) {
  if (seat.waited) seat.saw.clear();
  seat.waited = false;
}

function* lines(seat: Seat, page: Look, controls: HTMLElement[]) {
  keepHandles(seat, page);
  looksAgain(seat);
  function* each(): Generator<Listed> {
    for (const el of controls) {
      const [kind, label, holds, place] = [page.kind(el), page.label(el), page.holds(el), page.place(el)];
      if (written(el)) seat.saw.set(el, { name: `${kind} ${label}`, holds: heldIn(page, el) });
      const one = holds && page.choice(el);
      const of = one ? `, one of ${JSON.stringify(one.name)}: ${one.all.join(" | ")}` : "";
      const ref = () => tell(seat, page, el, place.by, place);
      yield { ref, kind, label, holds: holds + of, by: place.by, shows: page.shows(el) };
    }
  }
  yield* listed(each());
}

const PART = { controls: 60, lines: 40, text: 3_000 };
/** More of the page than one part: a keyboard's rows of steps are a line each, and its hundreds of keys no more than that. */
function isMuch(page: Look, part: HTMLElement) {
  if (page.plainText(part, PART.text).length >= PART.text) return true;
  const controls = Array.from(part.querySelectorAll<HTMLElement>(CONTROLS));
  if (controls.length <= PART.controls * 1.5) return false;
  function* each() {
    for (const el of controls)
      if (page.usable(el)) yield { kind: page.kind(el), label: page.label(el), holds: page.holds(el) };
  }
  return isLong(each(), PART.lines);
}
/** Of a text that is written in, this much is told at once. The list of controls has only how it begins. */
const WRITTEN = 5_500;
const isWriting = (el: HTMLElement) => isText(el) && (clean(textOf(el)).length >= 120 || /\S\n+\S/.test(textOf(el)));
/** The part of the page a control or a heading stands in: as much around it as says what it belongs to. */
function readAround(seat: Seat, page: Look, el: HTMLElement, others: HTMLElement[] = [], name = page.label(el)) {
  if (!others.length && isWriting(el)) {
    void seat.cursor.skim([el]);
    const [all, ref] = [textOf(el), refFor(seat, page, el)];
    isTold(seat, page, [ref]);
    looksAgain(seat);
    seat.saw.set(el, { name: `${page.kind(el)} ${page.label(el)}`, holds: heldIn(page, el) });
    const more = all.length - WRITTEN;
    const cut = more > 0 ? `\n… and ${more} characters more` : "";
    return success(`${say(name)} (${ref}) holds:\n${all.slice(0, WRITTEN)}${cut}`, { next: seat.next });
  }
  let part: HTMLElement = el;
  while (part.parentElement && part !== document.body && !others.every((o) => part.contains(o)))
    part = part.parentElement;
  for (let up = part.parentElement; up && up !== document.body && !isMuch(page, up); up = up.parentElement) part = up;
  const own = Array.from(part.querySelectorAll<HTMLElement>(CONTROLS)).filter(page.usable);
  if (el.matches(CONTROLS) && !own.includes(el) && page.usable(el)) own.unshift(el);
  const list = [...lines(seat, page, own)].slice(0, PART.controls);
  isTold(
    seat,
    page,
    list.map(([ref]) => ref),
  );
  void seat.cursor.skim([el]);
  const said = list.map(([, line]) => line).join("\n");
  return success(`Around ${say(name)}:\nControls:\n${said}\nText:\n${page.plainText(part, PART.text)}`, {
    next: seat.next,
  });
}

/** The one of these it just used, or that is on now. Else the part that holds them all, or each one's when that is most of the page. */
function readAll(seat: Seat, page: Look, all: HTMLElement[]): PageResult {
  const on = all.filter(isOn);
  const one = all.find((el) => el === seat.last?.entry.element) ?? (on.length === 1 ? on[0] : undefined);
  const [first, ...others] = one ? [one] : all;
  if (!first) return stale();
  const together = readAround(seat, page, first, others);
  if (!others.length || together.text.split("\n").length < PART.controls) return together;
  const parts = all.slice(0, 3).map((el) => readAround(seat, page, el));
  return success(parts.map((part) => part.text).join("\n"), { next: seat.next });
}

/** The first place on the page that says these words. `only`: these and no others. `but`: where it doesn't count. */
function wording(
  page: Look,
  words: string,
  { only = false, but }: { only?: boolean; but?: (el: Element) => boolean } = {},
): HTMLElement | undefined {
  const wanted = plain(words);
  if (!wanted) return;
  const has = (text: string) => holdsWords(clean(text), words, true);
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const { data, parentElement: el } = texts.currentNode as Text;
    if (!el || !data.trim() || but?.(el)) continue;
    if (only) {
      if (plain(data) === wanted && page.visible(el)) return el;
      continue;
    }
    // A heading is often drawn in pieces.
    const said = has(data) ? el : el.parentElement;
    if (said && page.visible(said) && has(page.plainText(said, 400))) return said;
  }
}

/** What an agent used within this long says where it is. */
const RECENT_MS = 60_000;
/** Where each of the others is now: what it used last, and what it has selected or open. */
function whereabouts(state: PageState, seat: Seat): string {
  const all = [...state.seats.values()].flatMap((other) => {
    if (other === seat || !other.last || performance.now() - other.last.at > RECENT_MS) return [];
    const on = [...other.actor.choices.values()].filter(
      ({ piece, marked, seen }) =>
        marked && !seen && piece.el !== other.last?.entry.element && !state.stage.isPlain(piece),
    );
    const places = on.slice(-3).map(({ piece }) => say(state.entries.get(piece.el)?.label ?? piece.family));
    return [`${other.name} at ${say(other.last.name)}${places.length ? ` with ${places.join(", ")} on` : ""}`];
  });
  return all.length ? `${COLLEAGUES.at} ${all.join(". ")}.\n` : "";
}

/** What a control opens and closes, where the page says it: a menu, a panel, a section folded up. */
const partOf = (toggle: HTMLElement) =>
  toggle.localName === "summary"
    ? toggle.parentElement
    : document.getElementById(toggle.getAttribute("aria-controls") ?? toggle.getAttribute("popovertarget") ?? "");
/**
 * What is in the parts the page can open: from an open one, to open it again if somebody closes it, and from a closed
 * one what it keeps ready, as the page's own map of itself. A page that draws a part only once it opens says nothing.
 */
function parts(state: PageState, page: Look, all: HTMLElement[], learned?: SiteMap): SiteMap {
  const map: SiteMap = {};
  const inner = look(true);
  state.closed.clear();
  const shownNow = new Set(all.filter(isOn).map(partOf));
  for (const toggle of all) {
    const part = partOf(toggle);
    if (!part || part.contains(document.body)) continue;
    // Tabs may all have one panel between them: what is in it now is of the one that is on.
    if (shownNow.has(part) && !isOn(toggle)) continue;
    const opener = openerOf(page, toggle);
    if (page.visible(part) && (toggle.localName !== "summary" || part.hasAttribute("open"))) {
      for (const el of all) if (el !== toggle && part.contains(el)) state.inside.set(plain(page.label(el)), opener);
      continue;
    }
    // It was open once: what a page keeps ready in there may be of another time.
    if (learned?.[keyOf(opener)]?.at) continue;
    const holds = Array.from(part.querySelectorAll<HTMLElement>(CONTROLS)).filter(
      (el) => el !== toggle && inner.usable(el) && comesWith(part, el),
    );
    for (const el of holds) {
      const name = plain(inner.label(el));
      state.closed.set(name, state.closed.has(name) ? null : opener);
    }
    const names = holds.map((el) => [inner.kind(el), inner.label(el)] as const).filter((name) => ofInterface(...name));
    const opens = counted(names.map((name) => controlKey(...name)));
    if (opens.length && opens.length <= PART.controls) map[keyOf(opener)] = { opens, at: 0 };
  }
  return map;
}
/** It shows once the part around it does: nothing between them, or itself, is hidden on its own. */
function comesWith(part: HTMLElement, el: HTMLElement) {
  for (let up: HTMLElement | null = el; up && up !== part; up = up.parentElement)
    if (up.matches('[hidden],[inert],[aria-hidden="true"]') || getComputedStyle(up).display === "none") return false;
  return true;
}

/** The page this agent's next steps are written with in view. */
function sees({ stage }: PageState, seat: Seat, { at, page, drew }: NonNullable<Seat["ahead"]>) {
  stage.shows(seat.actor, page);
  seat.looked = at;
  seat.drew = drew;
}

/** What is drawn now is all there is: a cell that sounds just then looks as if it were empty. */
async function drawn({ drawings }: PageState) {
  if (drawings.all(true).some(({ sure }) => !sure)) await pause(FLASH_MS);
}
/** The filled cells of a drawing are told up to here. */
const CELLS = 1_200;
/** A drawing as it is told: its size, and the cells that hold something, by row. */
function lineOfDrawing({ name, grid: { across, down }, filled }: Drawing<Seat>): string {
  const rows = new Map<number, number[]>();
  for (const cell of filled) {
    const [column = 0, row = 0] = cell.split(",").map(Number);
    rows.set(row, [...(rows.get(row) ?? []), column]);
  }
  const all = [...rows].sort(([a], [b]) => a - b);
  const said = all.map(([row, columns]) => `row ${row}: ${ranges(columns.sort((a, b) => a - b))}`).join("; ");
  const cut = said.length > CELLS ? `${said.slice(0, CELLS)}…` : said;
  const size = `${across.length - 1} columns and ${down.length - 1} rows`;
  return `${JSON.stringify(name)}: ${size}. ${said ? `Filled: ${cut}` : "Nothing filled"}`;
}

/**
 * What its cursor goes over while its agent reads: what is about the place of its piece, so each of several is seen at
 * its own work and none lies over another. None without a place.
 */
function skims({ home }: Seat, page: Look, all: HTMLElement[]): HTMLElement[] | undefined {
  const el = home && drawnAgain(page, home);
  const at = el ? all.indexOf(el) : -1;
  return at < 0 ? undefined : [0, 5, 2, 9].flatMap((more) => all[at + more] ?? []);
}

const LINES = 250;
/** Handles kept with those of controls that left the page, which may be drawn again. */
const KEPT = 2_000;
/** A control keeps its handle for as long as it is on the page, so an agent goes on with the ones it knows. */
function read(
  state: PageState,
  seat: Seat,
  page: Look,
  { room: whole, changes = false, going = false, known }: Read,
): PageResult {
  const { stage } = state;
  const [now, all] = [shown(state, page), page.all()];
  if (!going || !stage.settling(performance.now(), state.moves)) {
    digest(state, page);
    const click = state.recent.find(({ silent }) => silent);
    const there = [...now.controls.values()].map(({ name }) => name);
    if (click && opened(state, click, there)) click.silent = click.quiet = false;
  }
  const drawings = state.drawings.all(true);
  const seen = { at: performance.now(), page: now, drew: new Map(drawings.map(({ el, filled }) => [el, filled])) };
  // The steps still being done were written with the page before this one in view.
  seat.ahead = going ? seen : undefined;
  if (!going) sees(state, seat, seen);
  // Its steps are over: nobody waits for it now.
  if (changes && !going) stage.goesOn(seat.actor, performance.now(), 0);
  for (const el of now.on) if (!state.entries.has(el)) state.entries.set(el, placed(page, el));
  // What a click showed says more than what is written ready: a page often fills a menu as it opens.
  const learned = known ?? state.known;
  const site = { ...parts(state, page, all, learned), ...learned };
  state.known = site;
  // What it was told of before stays good, listed again or not: a long page's controls don't all fit.
  if (seat.refs.size > KEPT)
    for (const [ref, { element }] of seat.refs) if (!element.isConnected) seat.refs.delete(ref);
  const controls = new Map<string, string>();
  let used = 0;
  let more = all.length > LISTED;
  const names = new Map<string, number>();
  for (const el of all) {
    const name = controlKey(page.kind(el), page.label(el));
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  const inside = mapLines(site, new Set(names.keys()), seat.told);
  const map = inside.length
    ? `\nNot on the page now, and what opens or brings it. Name what is opened, and what opens it is clicked first. What is brought comes with your own click:\n${inside.join("\n")}`
    : "";
  const where = whereabouts(state, seat);
  const drew = drawings.map(lineOfDrawing);
  const keys = instrument(state, page, all);
  const played = new Set(keys?.values());
  const [plays, music] = [keys && keyboardLine([...keys.keys()]), musicLine(state)];
  const sounds = plays ? `\n${[`${plays} ${HOW}`, music].filter(Boolean).join("\n")}` : "";
  const grids = drew.length
    ? `\nDrawings, with no controls in them. A cell is COLUMN,ROW from the top left: click 3,5 @ NAME, or set {1-3,7},5 @ NAME = on or off:\n${drew.join("\n")}`
    : "";
  const room = whole - map.length - where.length - grids.length - sounds.length;
  const rows = all.filter((el) => !played.has(el));
  for (const [key, line] of lines(seat, page, rows)) {
    if (controls.size >= LINES || used > room * 0.6) {
      more = true;
      break;
    }
    controls.set(key, line);
    used += line.length + 1;
  }
  const left = Math.max(500, room - used - 300);
  // What is written in a text of its own is as much of the page as what stands beside it.
  const writings = all.filter(isWriting).flatMap((el) => {
    const lines = textOf(el)
      .slice(0, Math.min(WRITTEN, left / 2))
      .split("\n");
    return [`${say(page.label(el))} holds:`, ...lines.filter((line) => line.trim())];
  });
  const others = page.pageText(Math.max(500, left - writings.join("\n").length), false);
  const text = [...writings, ...others.split("\n")];
  const before = seat.seen;
  const { lines: mine } = seat;
  seat.lines = new Set();
  seat.seen = { href: here(), controls, text, drawings: drew, instrument: plays };
  const next = seat.next;
  const place = `${where}${location.origin} | ${clean(document.title)}`;
  const rest = more
    ? "\nThe page has more controls than fit here. Name one all the same, or read NAME for the part around it."
    : "";
  const elements = (refs: string[]) => refs.flatMap((ref) => seat.refs.get(ref)?.element ?? []);
  const own = skims(seat, page, all);
  if (changes && before && before.href === here()) {
    const drawn = [...controls].filter(([ref, line]) => before.controls.get(ref) !== line);
    const gone = [...before.controls.keys()].filter((ref) => !controls.has(ref));
    const old = new Set(before.text);
    const kept = new Set(text);
    const added = text.filter((line) => !old.has(line) && !mine.has(clean(line)));
    const lost = before.text.filter((line) => !kept.has(line));
    void seat.cursor.skim(own ?? elements(drawn.map(([ref]) => ref)));
    // What is new says nothing of how many there are, with others of its name that stayed as they were.
    const called = (rows: typeof drawn) =>
      rows.flatMap(([ref]) => {
        const entry = seat.refs.get(ref);
        return entry ? [keyOf(entry)] : [];
      });
    const told = called(drawn);
    const counts = [...new Set(called(drawn.filter(([ref]) => !before.controls.has(ref))))].flatMap((name) => {
      const [of = 0, here] = [names.get(name), told.filter((one) => one === name).length];
      return of > here ? [`${name}: ${of} in all, ${of - here} there before`] : [];
    });
    const redrawn = drew.filter((line) => !before.drawings.includes(line));
    const parts = [
      drawn.length && `Controls new or changed:\n${[...drawn.map(([, line]) => line), ...counts].join("\n")}`,
      gone.length && `Controls gone: ${gone.slice(0, 40).join(" ")}${gone.length > 40 ? " and more" : ""}`,
      redrawn.length && `Drawings as they are now:\n${redrawn.join("\n")}`,
      before.instrument === plays ? music : sounds.trim(),
      added.length && `Text added:\n${added.join("\n")}`,
      lost.length && `Text gone:\n${lost.slice(0, 12).join("\n").slice(0, 600)}`,
    ].filter(Boolean);
    if (!parts.length) return success(`${place}\nNone of its words or controls changed.${map}`, { next });
    const changed = `${place}\nOnly this changed on the page:\n${parts.join("\n")}`;
    if (changed.length < (used + text.join("\n").length) * 0.6) {
      isTold(
        seat,
        page,
        drawn.map(([ref]) => ref),
      );
      return success(`${changed.slice(0, room)}${map}`, { next });
    }
  }
  isTold(seat, page, controls.keys());
  // A look around, no two agents' the same.
  const [nth, refs] = [[...state.seats.values()].indexOf(seat), [...controls.keys()]];
  const around = () => elements([1, 4, 2, 5].map((i) => refs[(i * 11 + nth * 5) % refs.length] ?? ""));
  if (!changes) void seat.cursor.skim(own ?? around());
  const listing = `${place}\nControls:\n${[...controls.values()].join("\n")}${rest}${map}${grids}${sounds}\nText:\n${text.join("\n")}`;
  return success(listing.slice(0, whole), { next });
}

/**
 * A one-time decision applies to the form and the row the person was told of. This snapshot stays in the isolated
 * document, but for the few words that say which one it is.
 */
function reviewOf(
  state: PageState,
  { actor: { box } }: Seat,
  page: Look,
  el: HTMLElement,
): NonNullable<Entry["review"]> {
  const form = formFor(el);
  const dialog = dialogFor(el);
  // A menu or a question is about the row it was opened from, which many a page puts aside meanwhile.
  const under = covered(state);
  const all = under.length ? look(false, under) : page;
  const from = box?.el.contains(el) && !box.el.contains(box.from) && box.from.isConnected ? box.from : undefined;
  const [own, its] = [rowIn(all, el), from && rowIn(all, from)];
  const of = from && its && its !== own ? wordsBy(all, from) : "";
  const at = wordsBy(all, el) || (dialog ? wordsIn(all, dialog) : of ? "" : wordsAround(all, el));
  const rows = [its, own].map((row) => row && allOf(all, row));
  const inputs =
    form &&
    Array.from(form.elements).flatMap((field) => {
      if (
        !(
          field instanceof HTMLInputElement ||
          field instanceof HTMLSelectElement ||
          field instanceof HTMLTextAreaElement
        ) ||
        field.matches(':disabled,[type="hidden"]') ||
        page.sensitive(field)
      )
        return [];
      return [[field.name, field.value, field instanceof HTMLInputElement && field.checked]];
    });
  const about = own || its ? rows : headingOver(all, el);
  return {
    all: JSON.stringify([dialog && page.plainText(dialog, 500), form && page.plainText(form, 500), inputs, about]),
    beside: (of && at ? `${of} · ${at}` : of || at).slice(0, 200),
  };
}
/** What its agent hears when what a person decided about isn't as they were told. */
const unlike = (name: string, was?: Entry["review"], is?: Entry["review"]) =>
  was?.beside && is?.beside && was.beside !== is.beside
    ? `The person was asked about ${say(name)} by ${say(was.beside)}, and it stands by ${say(is.beside)} now. Nothing was done. Read the page, and ask again if that is still to be done.`
    : "The page changed since the person's answer. Read it and go on.";

/** What a click on one of several buttons sets, by what the page calls them. None: it chooses nothing among others. */
const ONE_OF = 'input[type="radio"],[role="radio"],[role="option"],[role="menuitemradio"]';
const settingOf = (page: Look, el: HTMLElement) =>
  (takes(el) === "switch" || el.matches(ONE_OF)) && !isSet(el)
    ? (page.group(el)?.name ?? (el.matches(ONE_OF) ? "" : undefined))
    : undefined;

function riskFor(page: Look, command: OnControl, el: HTMLElement, setting = settingOf(page, el)) {
  const control = trigger(command, el);
  const form = formFor(control);
  const dialog = dialogFor(control);
  const target = linkFor(command, el);
  const path = target && URL.canParse(target) ? new URL(target).pathname : "";
  const heading = (dialog ?? form)?.querySelector('h1,h2,h3,legend,[role="heading"]');
  const context = [
    path,
    form?.id,
    form?.getAttribute("name"),
    dialog?.getAttribute("aria-label"),
    dialog && page.plainText(dialog, 280),
    heading && page.plainText(heading, 220),
  ].join(" ");
  const identity = [
    control.id,
    control.getAttribute("name"),
    control.title,
    control.getAttribute("aria-label"),
    control instanceof HTMLInputElement && ["button", "submit"].includes(control.type)
      ? control.value
      : page.plainText(control, 160),
  ].join(" ");
  const label = page.label(control);
  const risk = controlRisk(command, label, identity, context);
  if (risk || setting === undefined || !clicks(command)) return risk;
  // “Everyone” gives as much away as a button as it does as a line of a list.
  const about = `${context} ${form ? page.plainText(form, 280) : ""}`;
  return controlRisk({ action: "select", tab: "", ref: "", text: label }, setting, identity, about);
}
const leaves = (link: string | undefined) => !!link && !link.startsWith(`${location.origin}/`);
const CLICK = { action: "click", tab: "", ref: "" } as const;
/** Clicked for an agent that didn't ask for it, to get to what it did ask for. */
const harmless = (page: Look, el: HTMLElement) => !riskFor(page, CLICK, el) && !leaves(linkFor(CLICK, el));

type End = { el: HTMLElement; side?: Side } | { at: Point };
/** Where a hand takes hold of it. An edge is held a little inside: over the handle most pages have there. */
const holdOf = (el: HTMLElement, { side, at }: Spot) => at ?? pointOn(el, side, 2);
/** What is dragged, or what it is let go on, needn't be a control: a card, the title of a column. */
function things(page: Look, on: string): HTMLElement[] {
  const all = named(page, "drag", on);
  if (all.some((el) => isNamed(page, el, on))) return all;
  const said = wording(page, on, { only: true }) ?? (all.length ? undefined : wording(page, on));
  return said ? [said] : all;
}
/** `drawing`: the one it is dragged from, which a cell that names none is in. */
function endOf(
  state: PageState,
  seat: Seat,
  page: Look,
  { on = "", among, ref, side, at }: NonNullable<Act["to"]>,
  drawing?: string,
): End | PageResult {
  const cell = cellOf(state, { on, among: among ?? drawing });
  if (cell) {
    const at = middleOf(cell.drawing, cell.cell);
    return at ? { at } : noCell(cell);
  }
  const other = elsewhere(seat, page, ref ?? among);
  if (other) return reject(other);
  if (ref !== undefined) {
    const entry = seat.refs.get(ref);
    const el = entry && drawnAgain(page, entry);
    return el ? { el, side } : replaced();
  }
  const all = things(page, on);
  if (at && !all.some((el) => isNamed(page, el, on))) return { at };
  const [el, ...others] = meant({ ...seat }, page, all, on, among);
  if (!el) return missing(`Nothing is named ${say(on)}, to let go of it there.`, { kept: true });
  return others.length ? several(seat, page, [el, ...others], on) : { el, side };
}
/** The control that something is let go on. At a point of the window that may be itself, or what it is in. */
function landsOn({ chip }: PageState, end: End, el: HTMLElement): HTMLElement | undefined {
  if ("el" in end) return end.el;
  const on = elementAt(end.at, chip)?.closest<HTMLElement>(CONTROLS);
  return on && !on.contains(el) && !el.contains(on) ? on : undefined;
}
/** What a drag made of its box, in pixels of its agent's own picture. */
function became(was: DOMRect, now: DOMRect, scale: number) {
  const px = (n: number) => Math.round(n * scale);
  const sizes = [[was.width, now.width, "wide"] as const, [was.height, now.height, "high"] as const];
  const other = sizes.filter(([from, to]) => px(from) !== px(to));
  if (other.length)
    return other.map(([from, to, how]) => `${px(from)} pixels ${how} before and ${px(to)} now`).join(", ");
  const [right, down] = [px(now.left - was.left), px(now.top - was.top)];
  const ways = [right && `${Math.abs(right)} pixels ${right > 0 ? "right" : "left"}`];
  ways.push(down && `${Math.abs(down)} pixels ${down > 0 ? "down" : "up"}`);
  return ways.some(Boolean) ? `${ways.filter(Boolean).join(" and ")} of where it was` : "";
}
/** False: nothing takes it there. Else what the page shows of it, if anything. */
async function carry(
  state: PageState,
  seat: Seat,
  page: Look,
  el: HTMLElement,
  spot: Spot,
  end: End,
  scale = 1,
  piece?: Piece<HTMLElement>,
): Promise<string | false> {
  const under = (at: Point) => elementAt(at, state.chip);
  const [from, edge] = [holdOf(el, spot), spot.at ?? pointOn(el, spot.side)];
  const [x, y] = "el" in end ? pointOn(end.el, end.side) : end.at;
  // Its edge ends there, and not the hand that holds it a little further in.
  const to: Point = [x + from[0] - edge[0], y + from[1] - edge[1]];
  const grip = under(from);
  // What holds an edge often lies over it, beside the thing itself.
  const held = grip && (spot.side || el.contains(grip)) ? grip : el;
  const on = el instanceof HTMLCanvasElement ? hearsAt(el, from, state.chip) : held;
  const { changes } = state;
  const was = el.getBoundingClientRect();
  touches(state, seat, page, el, { dragged: true }, piece);
  // What comes of it says nothing of what a click there opens.
  state.clicked = undefined;
  state.carries = seat;
  try {
    const clicks = harmless(page, el) && !linkFor(CLICK, el);
    if (!(await drag(on, { from, to, under, goes: seat.cursor.carry, clicks }))) return false;
    const now = el.isConnected && became(was, el.getBoundingClientRect(), scale);
    if (now) return `: ${now}.`;
    return state.changes > changes ? "." : ". Nothing in the page’s own words or controls changed with that.";
  } finally {
    state.carries = undefined;
    doing(state);
  }
}

/** Marked words are kept for the next step this long. */
const MARKED_MS = 600;
/** Words of the page's own text marked, from the first to the last. */
function marks(
  state: PageState,
  seat: Seat,
  page: Look,
  step: Step,
  { on = "", rest = 0, looks, behind }: Act,
  to: string,
): Aim | PageResult {
  const { stage } = state;
  const { actor } = seat;
  // What shows the words may have made way for somebody else's since.
  const lost = stage.held(actor)?.el;
  if (lost && untried(state, seat, step, lost) && harmless(page, lost)) return first(state, seat, page, step, lost);
  const [passage, ...others] = passages(page, on, to);
  if (!passage) {
    const brings = shownBy(state, seat, page, step);
    if (brings) return first(state, seat, page, step, brings);
    return missing(`No text of the page goes from ${say(on)} to ${say(to)}.`);
  }
  if (others.length)
    return reject(`${others.length + 1} places of the page begin with ${say(on)}. Write more of its first words.`);
  const { el } = passage.first;
  if (stage.waits(actor, pieceOf(page, el), "click", performance.now())) return waiting();
  const at = () => {
    reveal(state, seat, el, true);
    return startOf(passage);
  };
  const again = () => {
    const [one, more] = passages(look(), on, to);
    return more ? undefined : one;
  };
  const act = async () => {
    const was = new Map(page.all().flatMap((one) => (written(one) ? [[one, page.holds(one)] as const] : [])));
    const loading = busy();
    stage.clicked(actor, el, performance.now());
    doing(state);
    state.carries = seat;
    try {
      if (!(await mark(passage, again, seat.cursor.carry))) return replaced();
    } finally {
      state.carries = undefined;
      doing(state);
    }
    const [now, after] = [performance.now(), look()];
    // Its playhead goes where the words are: no less this agent's doing than if it had written it there.
    for (const [one, held] of was) if (one.isConnected && after.holds(one) !== held) wrote(state, seat, after, one);
    if (rest) state.marked = { seat, until: now + Math.min(rest, MARKED_MS) };
    stage.goesOn(actor, now, rest, looks, pieceOf(after, el), !!behind);
    seat.last = { entry: entryOf(after, el), name: on, at: now };
    seat.saw.clear();
    const text = `Selected the text from ${say(on)} to ${say(to)}: ${passage.count} word${passage.count > 1 ? "s" : ""}.`;
    return success(text, { next: seat.next, busy: loading });
  };
  return { el, gesture: "click", at, act };
}

/** Where an agent goes next, and what it does there. `text`: the value it gives the control. */
type Aim = {
  el: HTMLElement;
  gesture: Gesture;
  /** Where on it, when not wherever a cursor is best seen. */
  at?: () => Point;
  sets?: Seat["sets"];
  act: () => PageResult | Promise<PageResult>;
};
/** A page draws what a click opens a moment after it. */
const DRAWS_MS = 250;
/** What another agent turned off and doesn't come on again by then won't. */
const BACK_MS = 800;
/** A field that shows the same this long after something else was selected is that one's. */
const REDRAWS_MS = 350;

/** How long one visit goes on. At its end the worker hears of what was done, and a stop of the person's is heeded. */
const ROW_MS = 400;
/** Fewer than this are as soon looked for one by one. */
const ROW = 3;
/**
 * A step, and those right behind it for as long as each only sets what it is, as down a row of a drum machine: the way
 * from the worker to the page and back takes longer than such a step. The rest is the worker's.
 */
async function visit(state: PageState, seat: Seat, task: Act): Promise<PageResult> {
  const from = performance.now();
  const stays = () => world.agentesTab === state && [...state.seats.values()].includes(seat) && state.leaves < from;
  const { next = [], plan, hold } = task;
  const did: Done[] = [];
  const one = async (task: Act, known?: HTMLElement) => {
    const result = await act(state, seat, task, known);
    const { clicked, sets } = seat.step ?? {};
    if (!result.ok || result.missing || result.waiting || result.needs || result.asks) return { result };
    const turns = clicked && turned(clicked);
    if (turns) state.turns.add(clicked.like);
    // One that turned at once is past doubt, whatever a click on another does to it.
    did.push({ task, result, ...(turns ? {} : { clicked }) });
    return { result, goesOn: !!sets && stays() && performance.now() - from < ROW_MS };
  };
  let { result, goesOn } = await one(task);
  if (!did.length) return result;
  const known = goesOn && next.length >= ROW ? calledJust(next) : [];
  for (const [i, behind] of next.entries()) {
    if (!goesOn) break;
    const step = `${task.step}-${i}`;
    ({ result, goesOn } = await one({ kind: "do", plan, hold, ...behind, step, follows: true }, known[i]));
  }
  const results: Good[] = [];
  for (const step of did) results.push(stays() ? await again(state, seat, step) : step.result);
  const [first = success(""), ...also] = results;
  const { next: free, busy } = also.at(-1) ?? first;
  return { ...first, next: free, busy, also };
}
/** Whether a click turned it, as far as it can be found again. */
function turned({ entry, stood }: Clicked) {
  const el = drawnAgain(look(), entry);
  return !el || isSet(el) !== stood;
}
/** One that turns later than others like it has this long. */
const TURNS_MS = 60;
/**
 * A click may do something else first: on a cell that a long note covers it cuts the note short, and only the next one
 * puts one there. Whoever sees a switch stay as it was clicks again, and so does this, where others like it turn at once.
 */
async function again(state: PageState, seat: Seat, { task, result, clicked }: Done): Promise<Good> {
  if (!clicked || !state.turns.has(clicked.like)) return result;
  const turns = async () => {
    const end = performance.now() + TURNS_MS;
    while (!turned(clicked) && performance.now() < end) await pause(8);
    return turned(clicked);
  };
  if (await turns()) return result;
  const { next, held, reviewed, ...same } = task;
  await act(state, seat, { ...same, step: `${task.step}-again`, stood: clicked.stood });
  if (await turns()) return result;
  const stays = clicked.stood ? "on" : "off";
  return { ...result, text: `Clicked ${say(clicked.entry.label)} twice, and it stays ${stays}.`, stuck: true };
}
/** For each of these steps the one control called just that, all found in one look. */
function calledJust(steps: Behind[]) {
  const page = look();
  return steps.map(({ command, on, among }) => {
    const [el, more] = on && !among ? named(page, command.action, on) : [];
    return el && !more && on && isNamed(page, el, on) ? el : undefined;
  });
}

/** Drawn again, it stands where the other one stood. */
const SPOT = 4;
/** One step: the cursor goes there, and what it does happens as it lands, on the page as it is then. */
async function act(state: PageState, seat: Seat, task: Act, known?: HTMLElement): Promise<PageResult> {
  if (seat.step?.id !== task.step) seat.step = { id: task.step, from: performance.now(), tried: new Map(), known };
  looksAgain(seat);
  // Its drawing says where a cell is, and no picture its agent got.
  if (task.spot?.at && !task.to && cellOf(state, task)) task = { ...task, spot: undefined, scrolled: undefined };
  const { step, ahead } = seat;
  if (task.plan !== seat.plan) {
    if (ahead) sees(state, seat, ahead);
    [seat.plan, seat.ahead, seat.among] = [task.plan, undefined, undefined];
  }
  const attempt = async () => {
    const aimed = aim(state, seat, step, task);
    if (!("act" in aimed)) return task.follows && aimed.ok && aimed.missing ? success("", { asks: true }) : aimed;
    // A point is one of the window as it is.
    if (!task.spot?.at) reveal(state, seat, aimed.el);
    const { left, top } = aimed.el.getBoundingClientRect();
    seat.sets = aimed.sets;
    const there = await seat.cursor.travel(aimed.at?.() ?? aimed.el, aimed.gesture, task.behind);
    seat.sets = undefined;
    if (!there) return aimed.act();
    if (world.agentesTab !== state || seat.step !== step) return stale();
    // Everything again: others acted on the page while it was on its way.
    const still = aim(state, seat, step, task, true);
    if (!("act" in still)) return still;
    const now = still.el.getBoundingClientRect();
    const stands = still.el === aimed.el || Math.hypot(now.left - left, now.top - top) < SPOT;
    return stands ? still.act() : waiting();
  };
  return patiently(state, seat, attempt, task.once || document.hidden);
}

const SCROLLS_MS = 1_500;
/**
 * Brings it into sight. With another agent at work elsewhere on the page the window stays, and the cursor at its edge.
 * `inner`: also when it is in the window, and out of sight in a part that scrolls by itself.
 */
function reveal(state: PageState, seat: Seat, el: HTMLElement, inner = false) {
  if (state.carries) return;
  const { top, bottom, left, right } = el.getBoundingClientRect();
  if (top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth) {
    if (inner) el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    return;
  }
  const { scrolled } = state;
  const now = performance.now();
  if (scrolled && scrolled.seat !== seat && now - scrolled.at < SCROLLS_MS) return;
  state.scrolled = { seat, at: now };
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
}

/** The command a step comes down to on this control: setting a switch is a click, and choosing in a list a choice. */
function concrete(command: OnControl, el: HTMLElement): OnControl {
  if (command.action !== "set") return command;
  const way = takes(el);
  return way === "switch"
    ? { ...command, action: "click" }
    : { ...command, action: way === "option" || way === "list" ? "select" : "fill" };
}

/** All it does is give this control a value it takes: nobody's place changes with it, and no person decides it. */
function onlySets({ stage }: PageState, page: Look, command: OnControl, el: HTMLElement): boolean {
  const does = concrete(command, el);
  const way = takes(el);
  if (does.action === "add") return way === "text";
  if (!way || way === "list" || (does.action === "click" ? way !== "switch" : command.action !== "set")) return false;
  const piece = pieceOf(page, el);
  if (piece.place && !stage.isPlain(piece)) return false;
  if (el instanceof HTMLSelectElement && "text" in does && !optionOf(el, does.text)) return false;
  return !riskFor(page, does, el) && !leaves(linkFor(does, el));
}
/** The first of these that isn't on the page now or does more than set what it is. Asking changes nothing. */
function unsure(state: PageState, seat: Seat, steps: Coming[]): number {
  const page = look();
  const copy = { ...seat };
  return steps.findIndex(({ action, on, among, ref = "", text = "" }) => {
    if (action === "say") return false;
    if (action === "mark" || action === "replace") return true;
    const cell = cellOf(state, { on, among });
    if (cell) return !state.stage.isPlain(pieceOfDrawing(page, cell.drawing)) || !middleOf(cell.drawing, cell.cell);
    const entry = seat.refs.get(ref);
    const all = on ? ofLast(state, seat, page, named(page, action, on), { on, among }) : [];
    if (!Array.isArray(all)) return true;
    const [el, ...others] = on ? meant(copy, page, all, on, among) : [entry && drawnAgain(page, entry)];
    if (!el || others.length || !page.usable(el) || elsewhere(seat, page, on ? among : ref)) return true;
    copy.last = { entry: entryOf(page, el), name: page.label(el), at: performance.now() };
    return !onlySets(state, page, { action, tab: "", ref, text } as OnControl, el);
  });
}

/** What this step does next: where and what, or an answer. `again`: the control it was on its way to is the one. */
function aim(state: PageState, seat: Seat, step: Step, task: Act, again = false): Aim | PageResult {
  const { carries, marked } = state;
  if (carries || state.stage.settling(performance.now(), state.moves)) return waiting();
  if (marked && marked.seat !== seat && performance.now() < marked.until) return waiting();
  const [left, top] = task.scrolled ?? [scrollX, scrollY];
  if (Math.hypot(left - scrollX, top - scrollY) >= 1) window.scrollTo({ left, top, behavior: "instant" });
  state.look = look();
  try {
    return weigh(state, seat, state.look, step, task, again);
  } finally {
    state.look = undefined;
  }
}
function weigh(state: PageState, seat: Seat, page: Look, step: Step, task: Act, again: boolean): Aim | PageResult {
  const { stage } = state;
  const { actor } = seat;
  const { command, reviewed } = task;
  const now = performance.now();
  digest(state, page);
  // What the last click showed is still to come: one more now, and nobody could tell whose that is.
  if (stage.pending) return waiting();
  if (command.action === "press" && command.key === "Escape" && command.ref === PAGE_KEYS && !task.on) {
    doing(state);
    pressEscape(page);
    stage.goesOn(actor, now, task.rest ?? 0, task.looks, undefined, !!task.behind);
    return success("Pressed Escape.", { next: seat.next, busy: busy() });
  }
  if (command.action === "mark") return marks(state, seat, page, step, task, command.to);
  if (command.action === "replace") return rewrites(state, seat, page, task, command);
  const cell = cellOf(state, task);
  if (cell) return onCell(state, seat, page, step, task, { ...command }, cell);
  if (command.action === "read" && task.on) {
    const drawing = state.drawings.all(true).find(({ name }) => plain(name) === plain(task.on ?? ""));
    if (drawing) return drawing.sure || now - step.from > FLASH_MS ? success(lineOfDrawing(drawing)) : waiting();
  }
  const found = locate(state, seat, page, step, task, again);
  if (!("entry" in found)) return found;
  const { ref, entry } = found;
  step.found = found;
  const el = entry.element;
  if (stage.resumes(actor, el)) {
    const at = state.recent.findIndex(({ by }) => by === actor);
    [state.clicked] = at < 0 ? [] : state.recent.splice(at, 1);
    settle(state, page);
  }
  const does = step.list || step.picks ? ({ ...command, action: "click" } as const) : concrete(command, el);
  const control = trigger(does, el);
  const original = (at: Look) =>
    at.usable(el) &&
    fingerprint(at, el) === entry.fingerprint &&
    trigger(does, el) === control &&
    (control === el || (control === entry.submitter && at.usable(control)));
  if (!original(page))
    return task.held ? reject("The page changed since the person's answer. Read it and go on.") : replaced();
  if (does.action === "read") return readAround(seat, page, el);
  if (does.action === "scroll") {
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    state.scrolled = { seat, at: now };
    void seat.cursor.skim([el]);
    return success(`Scrolled to ${say(page.label(el))}.`, { next: seat.next });
  }
  /** The point of the window it was found by. */
  const at = task.spot?.at && !(task.on && isNamed(page, el, task.on)) ? task.spot.at : undefined;
  const end = task.to && endOf(state, seat, page, task.to);
  if (end && "ok" in end) return end;
  const piece = pieceOf(page, el);
  if (task.hold || task.follows || task.next) step.sets = onlySets(state, page, command, el);
  if (task.follows && !step.sets) return success("", { asks: true });
  if (task.hold && !step.sets) return waiting();
  const name = page.label(control);
  // Of several of one name, which one it was. What is at a point may have none.
  const by = control === el && entry.place?.by ? ` by ${say(entry.place.by)}` : "";
  const which = at ? `${control.matches(CONTROLS) ? `${say(name)} at ` : ""}${task.on}` : `${say(name)}${by}`;
  const done = made(state, seat, task, piece, { entry, name });
  const text = does.action === "fill" || does.action === "select" ? does.text : undefined;
  /** Why there is nothing to do. Null: only the next step tells. */
  const already = () => {
    if (step.list) return;
    if (step.picks) return isSet(el) ? `${say(step.picks)} is ${name.slice(0, 80)} already.` : undefined;
    if (does.action === "add") return hasIt(el, does.text) ? `${which} has that text already.` : undefined;
    if (task.stood !== undefined && isSet(el) !== task.stood) return `${which} turned.`;
    if (text !== undefined) return holdsJust(el, text) ? `${which} is ${clean(text).slice(0, 80)} already.` : undefined;
    if (command.action === "set") {
      const on = turnsOn(command.text);
      return isSet(el) === on ? `${which} is ${on ? "on" : "off"} already.` : undefined;
    }
    return does.action === "click" && !at ? there(state, seat, page, piece, task.after) : undefined;
  };
  const nothing = (): PageResult | undefined => {
    const so = already();
    // The field may still show what was selected before.
    const { at: turned = 0, before } = state.turned ?? {};
    if (so && text !== undefined && now - turned < REDRAWS_MS && before?.get(el)?.holds === page.holds(el))
      return waiting();
    // The click that isn't made would have left the field it wrote in.
    if (so && does.action === "click") goesFromField(seat, el);
    // It counts on what it found there as if it had written it.
    if (so && text !== undefined) {
      actor.wrote.add(el);
      seat.puts.set(el, { text });
    }
    return so === null ? success("", { asks: true }) : so ? done(so, true) : undefined;
  };
  const writes = ["fill", "select", "press", "add"].includes(does.action);
  if (command.action === "set" && does.action === "click" && !step.picks && !step.list)
    if (!turnsOn(command.text) && !turnsOff(command.text))
      return reject(`${which} takes on or off, and not ${say(command.text)}. Nothing was done.`);
  if (!reviewed) {
    const lost = stage.lost(actor, piece);
    if (lost && untried(state, seat, step, lost.el) && harmless(page, lost.el))
      return first(state, seat, page, step, lost.el);
    if (lost && now - (step.tried.get(lost.el) ?? 0) < BACK_MS) return waiting();
    if (lost)
      return reject(
        `${say(page.label(lost.el))}, which you had selected, was turned off by somebody else and doesn't come on again. Nothing was done.`,
      );
    const off = stage.displaced(actor, piece);
    if (off)
      return reject(
        `${say(state.entries.get(off.el)?.label ?? off.family)}, which you had selected, isn't any more: somebody else selected another. Nothing was done. Select it again and go on, in the same call.`,
      );
    // Nobody is waited for, and no cursor goes there, for what is as it is to be.
    const so = task.dry ? undefined : nothing();
    if (so) return so;
    // What it wrote for this step is there no more, or what it is to send with this key.
    const key = does.action === "press";
    if (key || (!writes && !step.sets)) {
      const over = putBack(state, seat, page, step, key ? el : undefined);
      if (over) return over;
    }
    const rival = writes ? undefined : state.whose.rival(actor, page, el);
    if (rival) stage.areOne(piece, { family: familyOf(...controlOf(rival)) });
    if (stage.waits(actor, piece, writes ? "write" : "click", now)) return waiting();
  }
  // What is dragged is only moved. What it is let go on may do more with it.
  const onto = end && landsOn(state, end, el);
  const risk = !end ? riskFor(page, does, el, step.picks) : onto && riskFor(page, CLICK, onto);
  const link = linkFor(does, el);
  const gesture = ["fill", "press", "add"].includes(does.action) ? "type" : "click";
  if (reviewed) {
    const is = entry.review && reviewOf(state, seat, page, el);
    const same = risk === reviewed.risk && link === reviewed.link && is?.all === entry.review?.all;
    // The option of a list it was let open is what was asked about.
    if (!same && !step.list) return reject(unlike(name, entry.review, is));
    if (task.dry) return success(name);
    const so = nothing();
    if (so) return so;
  } else {
    const critical = risk || command.risk || leaves(link);
    if (critical || task.dry) {
      reveal(state, seat, el);
      if (critical) entry.review = reviewOf(state, seat, page, el);
      seat.held = { id: task.step, ref, entry, picks: step.picks };
      void seat.cursor.hold(el, gesture);
      const beside = critical && entry.review?.beside;
      const needs = { ref, ...(risk ? { risk } : {}), ...(link ? { link } : {}), ...(beside ? { beside } : {}) };
      return success(name, { needs });
    }
  }
  const changes = does.action === "add" || (text !== undefined && !(text && holdsJust(el, text)));
  const other = changes ? movedOn(state, seat, page, piece, does.action === "add") : undefined;
  if (other) return reject(other);
  // Somebody else is about to give it the same.
  if (text !== undefined && !step.list) {
    const same = ({ sets }: Seat) =>
      sets && plain(sets.text) === plain(text) && (sets.el.isConnected ? sets.el === el : sets.name === name);
    if ([...state.seats.values()].some((s) => s !== seat && same(s))) return waiting();
  }
  const click = (text: string, count = 1) => {
    if (count === 1 && !at && takes(el) === "switch")
      step.clicked = { entry, stood: isSet(el), like: piece.shape ?? piece.family };
    clickOn(state, seat, page, el, count, at);
    return done(text);
  };
  if (does.action === "click" || does.action === "double_click") {
    const act = () => {
      const setting = step.list ?? step.picks;
      if (setting) return click(`Set ${say(setting)} to ${name.slice(0, 80)}.`);
      // Moved while its cursor was on the way.
      if (!reviewed && !step.sets && putBack(state, seat, page, step)) return waiting();
      if (command.action === "set") return click(`Turned ${which} ${turnsOn(command.text) ? "on" : "off"}.`);
      return does.action === "double_click" ? click(`Double-clicked ${which}.`, 2) : click(`Clicked ${which}.`);
    };
    return { el, gesture, ...(at ? { at: () => at } : {}), act };
  }
  if (does.action === "drag") {
    if (!end) return replaced();
    const spot = { side: task.spot?.side, at };
    const act = async () => {
      const taken = await carry(state, seat, page, el, spot, end, task.scale);
      if (taken === false) return reject(`Nothing at ${does.to} takes ${which}: it is where it was.`);
      return done(`Dragged ${spot.side ? `the ${spot.side} edge of ` : ""}${which} to ${does.to}${taken}`);
    };
    return { el, gesture, at: () => holdOf(el, spot), act };
  }
  if (does.action === "add") {
    // In the line it ends with now.
    const at = () => {
      reveal(state, seat, lineOf(endIn(el)), true);
      return placeOf(endIn(el));
    };
    const lines = does.text.trim().split("\n");
    const what = lines.length > 1 ? `Added ${lines.length} lines to` : "Added to";
    const act = async () =>
      (await puts(state, seat, page, el, does.text, () => append(el, does.text))) ??
      done(`${what} ${which}: ${clip(lines[0])}.`);
    return { el, gesture, at, act };
  }
  return {
    el,
    gesture,
    ...(text === undefined ? {} : { sets: { el, name, text } }),
    act: async () => {
      if (does.action === "press") {
        doing(state);
        focusOn(el);
        const own = seat.puts.get(el);
        if (own) own.key = does.key;
        stage.writes(el, performance.now());
        keyed(el, does.key, page);
        stands(seat, el);
        return done(`Pressed ${does.key} in ${say(page.label(el))}.`);
      }
      if (takes(el) === "list") {
        if (!expanded(el)) clickOn(state, seat, page, el);
        const opens = { opener: el, opens: (step.opens ?? 0) + 1 };
        Object.assign(step, { list: name, from: performance.now(), found: undefined, ...opens });
        stage.goesOn(actor, performance.now(), ANSWERS_MS, false, piece);
        return waiting();
      }
      actor.wrote.add(el);
      wrote(state, seat, page, el, does.text);
      if (takes(el) === "slide") {
        doing(state);
        const failed = await slide(el, does.text, page);
        return failed ? reject(failed) : done(`Set ${which} to ${does.text}.`);
      }
      focusOn(el);
      const root = el.getRootNode() as Document | ShadowRoot;
      if (root.activeElement !== el || !original(look())) return stale();
      doing(state, does.action === "fill");
      const failed = does.action === "fill" ? fill(el, does.text) : choose(el, does.text);
      if (failed) return reject(failed);
      stands(seat, el);
      const chosen = el instanceof HTMLSelectElement ? clean(el.selectedOptions[0]?.label ?? "") : "";
      return done(does.action === "fill" ? `Filled ${which}.` : `Set ${which} to ${chosen.slice(0, 80)}.`);
    },
  };
}

/** For a step on this: once it is made, or there is nothing to do, where that leaves its agent, and what it is told. */
function made(
  state: PageState,
  seat: Seat,
  { rest = 0, looks, behind, on, among }: Act,
  piece: Piece<HTMLElement>,
  last: { entry: Entry; name: string },
) {
  const [was, just] = [busy(), among ? undefined : on];
  return (text: string, already = false): PageResult => {
    state.stage.goesOn(seat.actor, performance.now(), rest, looks, piece, !!behind);
    if (state.marked?.seat === seat) state.marked = undefined;
    seat.last = { ...last, at: performance.now(), just };
    seat.saw.clear();
    seat.held = undefined;
    return success(text, { next: seat.next, busy: was, ...(already ? { already } : {}) });
  };
}

type InDrawing = { cell: string; drawing: Drawing<Seat> };
/** The cell of a drawing that these words name, as `5,3 @ Piano roll`. */
function cellOf({ drawings }: PageState, { on, among }: { on?: string; among?: string }): InDrawing | undefined {
  const cell = among && cellIn(on);
  const drawing = cell && drawings.called(among);
  return cell && drawing ? { cell, drawing } : undefined;
}
const noCell = ({ cell, drawing: { name, grid } }: InDrawing) =>
  missing(`${say(name)} has ${grid.across.length - 1} columns and ${grid.down.length - 1} rows, and no ${say(cell)}.`, {
    series: true,
  });
const pieceOfDrawing = (page: Look, { el, name }: Drawing<Seat>): Piece<HTMLElement> => ({
  ...{ ...pieceOf(page, el), family: `drawing ${name}`, name: controlKey("drawing", name) },
  ...{ acts: true, draws: true },
});
/**
 * A step on a cell. A click on one that holds something takes that away: what somebody else put there since this agent
 * looked stays, and is what the click was for. So does what this agent takes back and somebody else has come to want.
 * What it saw there and somebody at work beside it wants is kept from it once: asked again in another call, it goes.
 */
function onCell(
  state: PageState,
  seat: Seat,
  page: Look,
  step: Step,
  task: Act,
  command: Act["command"],
  { cell, drawing }: InDrawing,
): Aim | PageResult {
  const { stage } = state;
  const { el, name, used } = drawing;
  const { action } = command;
  const which = `${say(cell)} in ${name}`;
  const turns = "text" in command ? /^(on|off)$/i.exec(command.text.trim())?.[0].toLowerCase() : undefined;
  if (action === "set" ? !turns : !["click", "double_click", "drag"].includes(action))
    return reject(`${which} is a cell of a drawing: it is clicked, dragged, or set to on or off.`);
  const end = task.to && endOf(state, seat, page, task.to, name);
  const onto = end && !("ok" in end) && landsOn(state, end, el);
  if (command.risk || (onto && riskFor(page, CLICK, onto)))
    return reject("Nobody can be asked about a cell of a drawing here. Ask the person in your reply.");
  if (!middleOf(drawing, cell)) return noCell({ cell, drawing });
  if (end && "ok" in end) return end;
  const piece = pieceOfDrawing(page, drawing);
  step.sets = !end && stage.isPlain(piece);
  if (task.follows && !step.sets) return success("", { asks: true });
  if (task.hold && !step.sets) return waiting();
  const done = made(state, seat, task, piece, { entry: entryOf(page, el), name: `${cell} @ ${name}` });
  const [full, last, saw] = [holds(drawing, cell), used.get(cell), seat.drew.get(el)];
  const by = last && last.by !== seat ? last.by.name : "";
  if (turns === "off" && !full) return done(`${which} is empty already.`, true);
  const there = action === "click" && last?.by !== seat && (last || saw) && !saw?.has(cell);
  if (full && turns !== "on" && !there && !end && by && last?.full) {
    const unseen = last.at > seat.looked;
    const again = last.kept !== undefined && last.kept !== task.plan;
    if (unseen || (last.at > seat.began && task.plan && !again)) {
      last.kept = task.plan;
      const since = unseen ? " since you looked" : ". Once more in another call clears it";
      return done(`${which} stays: ${by} wants it filled${since}.`, true);
    }
  }
  if (full && (turns === "on" || there)) {
    used.set(cell, { by: seat, at: performance.now(), full });
    return done(`${which} is filled already${there && by ? `: ${by} filled it` : ""}.`, true);
  }
  if (stage.waits(seat.actor, piece, "click", performance.now())) return waiting();
  const at = () => middleOf(drawing, cell) ?? pointOn(el);
  const act = async () => {
    if (end) {
      const taken = await carry(state, seat, page, el, { at: at() }, end, 1, piece);
      return taken === false ? reject(`Nothing takes ${which} there.`) : done(`Dragged ${which} to ${task.to?.on}.`);
    }
    touches(state, seat, page, el, {}, piece);
    const [point, twice] = [at(), action === "double_click"];
    const on = hearsAt(el, point, state.chip);
    press(el, 1, point, on);
    if (twice) press(el, 2, point, on);
    else used.set(cell, { by: seat, at: performance.now(), full: !full });
    return done(`${twice ? "Double-clicked" : !turns ? "Clicked" : full ? "Cleared" : "Filled"} ${which}.`);
  };
  return { el, gesture: "click", at, act };
}

/**
 * Why a click here would undo what it is for: another agent turned it on since this one looked, or it is the one that is
 * on. Null: only the next step tells.
 */
function there(
  { stage, clicks }: PageState,
  seat: Seat,
  page: Look,
  piece: ReturnType<typeof pieceOf>,
  after: string | undefined,
): string | null | undefined {
  const { el, name } = piece;
  if (!isOn(el)) return;
  const label = page.label(el);
  const last = clicks.get(name);
  const theirs = last && last.seat !== seat && last.at > seat.looked && (last.el === el || !last.el.isConnected);
  const open = expanded(el);
  if (!theirs && !open && !stage.isOne(piece)) return;
  if (!theirs && open) {
    if (after === undefined) return null;
    // Clicked to get to what it holds, which is there: where the page says that is, or else right after it.
    const box = partOf(el);
    const part = page.part(el, page.namesakes(page.kind(el), label));
    const holds = (next: HTMLElement) => (box ?? part.nextElementSibling)?.contains(next);
    if (!after || !named(page, "click", after).some(holds)) return;
  }
  if (!stage.isPlain(piece)) stage.joins(seat.actor, piece);
  const did = open ? "opened" : "turned";
  return `${say(label)} is ${open ? "open" : "on"} already${theirs ? `: ${last.seat.name} ${did} it${open ? "" : " on"}` : ""}.`;
}

/** What anybody put in a field and has yet to use is kept, when `by` another one it says something else now. */
function keeps(state: PageState, page: Look, el: HTMLElement, by?: Actor<HTMLElement>, now?: string) {
  for (const seat of state.seats.values()) {
    const { actor, puts } = seat;
    const own = puts.get(el);
    // Its key sent it off, as Enter does a comment, and the field is ready for the next one.
    if (own?.key && !textOf(el).trim()) {
      puts.delete(el);
      continue;
    }
    if (!own || actor === by || own.text === now || !actor.wrote.has(el) || seat.over.get(el)?.of) continue;
    if (state.stage.isForAll(actor, pieceOf(page, el))) seat.over.set(el, { entry: placed(page, el), ...own });
  }
}
/** Somebody clicked another one of a list: what the others wrote for theirs and had yet to use goes away with that. */
function leftBehind({ seats, whose, wrote }: PageState, page: Look) {
  for (const seat of seats.values()) {
    const { actor, puts, over } = seat;
    const of = whose.taken(actor);
    for (const el of of ? [...actor.wrote, ...actor.left] : []) {
      const [own, last] = [puts.get(el), wrote.get(el)];
      if (!of || !own || !el.isConnected || last?.seat !== seat || last.at < of.at) continue;
      over.set(el, { entry: placed(page, el), ...own, of, held: page.holds(el) });
    }
  }
}
/**
 * A slow page moves a field for all, as a playhead, once the click that does it was over and done with: what this agent
 * wrote there may have been moved by a colleague's click of just before or after.
 */
function movedLate({ clicks, wrote, stage, whose }: PageState, seat: Seat, page: Look) {
  const { actor, puts, over } = seat;
  const theirs = Math.max(...[...clicks.values()].filter((click) => click.seat !== seat).map(({ at }) => at));
  for (const el of whose.taken(actor) ? [] : actor.wrote) {
    const [own, put] = [puts.get(el), wrote.get(el)];
    if (!own || over.has(el) || !el.isConnected || put?.seat !== seat || own.stood === undefined) continue;
    const holds = page.holds(el);
    if (holds === own.stood) continue;
    own.stood = holds;
    if (isSame(own.text, held(el))) continue;
    if (theirs > put.at - ANSWERS_MS && (own.again ?? 0) < AGAIN && stage.isForAll(actor, pieceOf(page, el)))
      over.set(el, { entry: placed(page, el), text: own.text, key: own.key });
  }
}
const held = (el: HTMLElement) => ("value" in el && typeof el.value === "string" ? el.value : textOf(el));
/** The page only wrote the same another way, as 13:06 for 00:00:13:06 or 30 for 30%. */
function isSame(text: string, now: string) {
  const digits = (of: string) => of.replace(/\D/g, "").replace(/^0+/, "");
  return plain(text) === plain(now) || (/^\W*\d/.test(now) && /\d/.test(text) && digits(text) === digits(now));
}
/** How often what one wrote is written once more, on a page that doesn't leave it there. */
const AGAIN = 3;
/** What this agent wrote for what it does now, where somebody else moved it. Its own menu covers that, and closes first. */
function putBack(state: PageState, seat: Seat, page: Look, step: Step, into?: HTMLElement) {
  const menu = state.stage.menuOf(seat.actor);
  movedLate(state, seat, page);
  if (!seat.over.size) return;
  if (!menu) return overwritten(state, seat, page, into);
  const moved = [...seat.over].find(([el, { of }]) => !of && !menu.contains(el))?.[1];
  if (!moved || into || !menu.matches(MENUS)) return;
  const { closed } = step;
  if (closed?.menu === menu) {
    if (performance.now() - closed.at < CLOSES_MS) return waiting();
    seat.over.clear();
    return reject(
      `What you wrote in ${say(moved.entry.label)} was moved by somebody else. Nothing was done. Write it again and go on, in the same call.`,
    );
  }
  // Its last click outside of it is what opened it.
  const [by] = [...state.clicks.values()]
    .filter((click) => click.seat === seat && !menu.contains(click.el))
    .sort((a, b) => b.at - a.at);
  if (!by || !overwritten(state, seat, page)) return;
  step.closed = { menu, by: placed(page, by.el), at: performance.now() };
  step.tried.clear();
  doing(state);
  keyed(menu, "Escape", page);
  return waiting();
}
/** A menu is gone this soon after the key that closes it. */
const CLOSES_MS = 300;
/** It is this agent that writes there now. */
function wrote(state: PageState, seat: Seat, page: Look, el: HTMLElement, text?: string) {
  keeps(state, page, el, seat.actor, text);
  const name = controlKey(page.kind(el), page.label(el));
  for (const [field, { entry }] of seat.over) if (field === el || keyOf(entry) === name) seat.over.delete(field);
  const now = performance.now();
  state.stage.writes(el, now);
  state.wrote.set(el, { seat, at: now, text });
  if (text === undefined) seat.puts.delete(el);
  else seat.puts.set(el, { text, again: seat.puts.get(el)?.text === text ? seat.puts.get(el)?.again : 0 });
}
/** What its field says right after an agent wrote there. */
function stands({ puts }: Seat, el: HTMLElement) {
  const own = puts.get(el);
  if (own) own.stood = look().holds(el);
}
/** The beginning of a text, as others are told of it. */
const clip = (text = "") => say(text.trim());
/** A text of its own is there already: a call that was cut short is often sent once more. */
const hasIt = (el: HTMLElement, text: string) => loose(text).length > 40 && loose(textOf(el)).includes(loose(text));
/**
 * Words put in a text that others write in too. It is nobody's place, and what each of them wrote stays. Only while it
 * takes them does nobody else touch the page: there is one caret.
 */
async function puts(
  state: PageState,
  seat: Seat,
  page: Look,
  el: HTMLElement,
  text: string,
  writes: () => Promise<string | undefined>,
) {
  const [saw, held] = [seat.saw.get(el), heldIn(page, el)];
  state.carries = seat;
  doing(state, true);
  try {
    const failed = await writes();
    if (failed) return reject(failed);
  } finally {
    state.carries = undefined;
    doing(state, true);
  }
  // Nobody's words of before are written there again over these.
  for (const { puts } of state.seats.values()) puts.delete(el);
  // Its own are no news to it. A colleague's from before them still are.
  if (saw?.holds === held) seat.saw.set(el, { ...saw, holds: heldIn(page, el) });
  for (const line of text.split("\n")) seat.lines.add(clean(line));
  const caret = caretIn(el);
  if (caret) seat.cursor.carry(caret);
}
/** Other words in place of those of a text, wherever on the page it is that they can be written in. */
function rewrites(
  state: PageState,
  seat: Seat,
  page: Look,
  { on = "", among, rest = 0, looks, behind, reviewed }: Act,
  { to, text, ref, risk }: Rewrites,
): Aim | PageResult {
  const { stage } = state;
  const { actor } = seat;
  if (!on) return replaced();
  const other = elsewhere(seat, page, ref);
  if (other) return reject(other);
  const own = seat.refs.get(ref)?.element;
  const all = among ? named(page, "add", among) : page.all().filter((el) => fits("add", el));
  const fields = own ? [own].filter(page.usable) : ofLast(state, seat, page, all, { on: among ?? on });
  if (!Array.isArray(fields)) return fields;
  const [place, ...others] = placesOf(fields, on, to);
  const what = to ? `${say(on)} to ${say(to)}` : say(on);
  const done = (el: HTMLElement, said: string, already = false) => {
    const now = performance.now();
    stage.goesOn(actor, now, rest, looks, undefined, !!behind);
    seat.last = { entry: entryOf(page, el), name: page.label(el), at: now };
    return success(said, { next: seat.next, busy: busy(), ...(already ? { already } : {}) });
  };
  if (!place) {
    const [so, more] = text.trim() ? placesOf(fields, text) : [];
    if (so && !more) return done(so.el, `${say(page.label(so.el))} says ${clip(text)} already.`, true);
    const near = nearestTo(fields, on);
    const instead = near ? ` What is there is “${near}”.` : "";
    return missing(`No text that can be written in${among ? ` called ${say(among)}` : ""} holds ${what}.${instead}`);
  }
  if (others.length)
    return reject(`${others.length + 1} places hold ${what}. Write more of the words around the one you mean.`);
  const { el } = place;
  if (place.words === text) return done(el, `${say(page.label(el))} says ${clip(text)} already.`, true);
  if (stage.waits(actor, pieceOf(page, el), "write", performance.now())) return waiting();
  if (risk && !reviewed) return success(page.label(el), { needs: { ref: refFor(seat, page, el), risk } });
  const at = () => {
    reveal(state, seat, lineOf(place), true);
    return placeOf(place);
  };
  const act = async () =>
    (await puts(state, seat, page, el, text, () => rewrite(place, text))) ??
    done(el, `Replaced ${what} in ${say(page.label(el))}${text.trim() ? ` with ${clip(text)}` : ""}.`);
  return { el, gesture: "type", at, act };
}
/**
 * What it wrote for what it does next, once somebody else wrote over that, as a title goes where the playhead is, or had
 * another thing there. `into`: the field its key goes to, and of those for all no other.
 */
function overwritten(state: PageState, seat: Seat, page: Look, into?: HTMLElement): Aim | PageResult | undefined {
  const { stage } = state;
  const { actor, over } = seat;
  for (const [field, { entry, text, key, of, held }] of over) {
    const isBack = !of || state.whose.isBack(actor, of);
    if (isBack === undefined) continue;
    const el = drawnAgain(page, entry);
    if (into && !of && el !== into) continue;
    const isThere = !!el && page.usable(el) && (!!of || actor.wrote.has(el));
    if (of && isBack && !isThere && state.whose.isComing(actor, of)) return waiting();
    if (!isBack || !isThere || page.holds(el) === held) {
      over.delete(field);
      if (!isBack || !of || isThere) continue;
      return reject(
        `What you wrote in ${say(entry.label)} went away as somebody else selected another one there. Nothing was done. Write it again and go on, in the same call.`,
      );
    }
    if (stage.waits(actor, pieceOf(page, el), "write", performance.now())) return waiting();
    const whose = state.whose.of(actor, page, el, handsOf(state, page, seat));
    if (whose === "later") return waiting();
    if (whose === "other") continue;
    const act = () => {
      doing(state, true);
      focusOn(el);
      const at = look();
      wrote(state, seat, at, el, text);
      const failed = el instanceof HTMLSelectElement ? choose(el, text) : fill(el, text);
      if (!failed && key) keyed(el, key, at);
      const own = seat.puts.get(el);
      if (own) Object.assign(own, { key, again: (own.again ?? 0) + 1 });
      stands(seat, el);
      if (of) actor.wrote.add(el);
      stage.getsBack(actor, performance.now(), BACK_MS);
      return waiting();
    };
    return { el, gesture: "type", act };
  }
}

/** Out of the field it wrote in, as a click on this takes it. False: it is in none. */
function goesFromField({ puts }: Seat, el: HTMLElement) {
  const field = focused();
  if (!field || field === el || !puts.has(field)) return false;
  focusOn(el);
  return true;
}

/** It wasn't clicked for this step yet, or somebody else took it again since. */
function untried({ stage }: PageState, { actor }: Seat, { tried }: Step, el: HTMLElement) {
  const at = tried.get(el);
  return at === undefined || stage.lostSince(actor, el, at);
}
/** What shows again the panel or the tab this agent was at, or `read` something in, once somebody else has turned it. */
const shownBy = (state: PageState, seat: Seat, page: Look, step: Step, read = true) =>
  state.stage
    .showed(seat.actor, (el) => read && state.stage.isPlace(pieceOf(page, el)))
    .find((el) => page.usable(el) && untried(state, seat, step, el) && harmless(page, el));
/** Another control before the step's own: what brings back this agent's place, or what holds the control. */
function first(state: PageState, seat: Seat, page: Look, step: Step, el: HTMLElement): Aim | PageResult {
  const { stage, whose } = state;
  // Somebody turned this one off, and its agent clicked another one since: it goes on from there once that shows.
  if (stage.lostSince(seat.actor, el, 0) && whose.isDue(seat.actor, el)) return waiting();
  if (stage.waits(seat.actor, pieceOf(page, el), "click", performance.now())) return waiting();
  const act = () => {
    step.tried.set(el, performance.now());
    touches(state, seat, look(), el, { back: true });
    press(el);
    stage.getsBack(seat.actor, performance.now(), BACK_MS);
    return waiting();
  };
  return { el, gesture: "click", act };
}

/** Whether the last thing it did is what opened that. */
const justBy = ({ last }: Seat, by: string) => !!last && keyOf(last.entry) === by;
/** The menu its last step opened: the next name is of something in there. */
const menuAt = ({ stage }: PageState, seat: Seat) =>
  seat.actor.box && justBy(seat, seat.actor.box.by) ? stage.menuOf(seat.actor) : undefined;
/** What its last step opened or added, and it wasn't shown yet: what it goes on with is in there. */
function unseen(state: PageState, seat: Seat, page: Look): string | undefined {
  const { actor, last, looked } = seat;
  const { box } = actor;
  if (!box || !last || last.at < looked || !justBy(seat, box.by)) return;
  const entry = state.entries.get(box.one);
  const one = entry && drawnAgain(page, entry);
  if (one && page.usable(one)) return `${say(last.name)} ${box.closed ? "is open now" : "brought up something new"}`;
}

/** What opens the part that holds a control of this name, where it can be opened from here. Null: more than one does. */
function holder({ inside, closed }: PageState, page: Look, name: string) {
  const entry = inside.get(plain(name)) ?? closed.get(plain(name));
  const el = entry && drawnAgain(page, entry);
  return entry && el && page.usable(el) ? { entry, el } : entry === null ? null : undefined;
}

/** Where a page gives its news. */
const NEWS = '[role="status"],[role="alert"],[role="log"],[aria-live="polite"],[aria-live="assertive"]';
/**
 * Whether a control that is alone of its name is at what these words say. It may be all that is left of a list, and of
 * another record: its row says them then, or what stands over that. In no row it is enough that the page has them, and
 * not only in its news: “Ana was removed” says that there is no Ana.
 */
function isAt({ click }: Seat, page: Look, el: HTMLElement, words: string) {
  // It came with this agent's own click there: what a row turns into to be edited may not say whose it is.
  if (click?.among === words && !click.names.has(controlKey(page.kind(el), page.label(el)))) return true;
  const row = rowIn(page, el) ?? el.parentElement?.closest<HTMLElement>(ROWS);
  if (!row) {
    const news = (one: Element) => !el.closest(NEWS) && !!one.closest(NEWS);
    return !!wording(page, words, { but: news }) || named(page, "click", words).length > 0;
  }
  const over: string[] = [headingOver(page, el)];
  for (let up = row.parentElement; up; up = up.parentElement) over.push(up.getAttribute("aria-label") ?? "");
  return [...over, ...saidIn(page, row)].some((said) => holdsWords(said, words));
}
/**
 * Those that stand by these words: as the page is now, or as it was when this agent was told of them, since a colleague
 * may have changed what stands there. All of several, when nothing says which. `on`: the name they were found by.
 */
function standsBy(seat: Seat, page: Look, found: HTMLElement[], words: string, on = ""): HTMLElement[] {
  keepHandles(seat, page, found);
  // What a row said counts for as long as that row is there. The page may have written another one in its place.
  const told = (el: HTMLElement) => {
    const entry = seat.refs.get(seat.ids.get(el) ?? "");
    return entry?.told && !isMoved(seat, page, entry, el) ? entry.told : [];
  };
  const wasBy = (el: HTMLElement) => told(el).some((by) => holdsWords(by, words));
  const [only] = found;
  if (only && found.length < 2)
    return wasBy(only) || isBoth(page, only, on, words) || isAt(seat, page, only, words) ? found : [];
  const ways = [
    () => standing(page, found, words, true),
    () => found.filter((el) => loose(told(el)[0] ?? "") === loose(words)),
    () => found.filter(wasBy),
    () => (on ? found.filter((el) => isBoth(page, el, on, words)) : []),
    () => under(page, found, words),
  ];
  // “Blue shirt” is the card called just that before the one of a “Marine blue shirt”.
  const saysJust = (el: HTMLElement) =>
    page
      .plainText(page.part(el, found), 2_000)
      .split("\n")
      .some((line) => plain(line) === plain(words));
  for (const way of ways) {
    const those = way();
    const just = those.length > 1 ? those.filter(saysJust) : [];
    if (those.length) return just.length ? just : those;
  }
  return found;
}

/** “2nd” or “last”: which one of a name, as they stand on the page from the top and from the left. */
const NTH = /^(?:(\d{1,3})(?:st|nd|rd|th)|first|last)$/i;
const HANDLE = /^e\d+$/;
function nthOf(found: HTMLElement[], words: string): HTMLElement[] {
  const [, n = "1"] = NTH.exec(words) ?? [];
  const boxes = found.map((el) => ({ el, box: el.getBoundingClientRect() })).sort((a, b) => a.box.top - b.box.top);
  const rows: (typeof boxes)[] = [];
  for (const one of boxes) {
    const row = rows.at(-1);
    const head = row?.[0]?.box;
    if (row && head && one.box.top < (head.top + head.bottom) / 2) row.push(one);
    else rows.push([one]);
  }
  const all = rows.flatMap((row) => row.sort((a, b) => a.box.left - b.box.left));
  const one = all.at(/^last$/i.test(words) ? -1 : Number(n) - 1);
  return one ? [one.el] : [];
}
/** Of the controls a name fits, those it can mean: one alone, once something tells. */
function meant(seat: Seat, page: Look, found: HTMLElement[], on: string, among?: string): HTMLElement[] {
  if (among && NTH.test(among)) return nthOf(found, among);
  // `Clip @ e12`: that one itself, or the one that stands by it.
  const entry = among && HANDLE.test(among) ? seat.refs.get(among) : undefined;
  const by = entry && drawnAgain(page, entry);
  if (by) return found.includes(by) ? [by] : beside(found, by);
  // Words that told one row from the others hold for the steps after it: it is still at that row.
  if (among) seat.among = among;
  if (among) return standsBy(seat, page, found, among, on);
  if (found.length < 2) return found;
  keepHandles(seat, page, found);
  const { last } = seat;
  const used = last && performance.now() - last.at < RECENT_MS ? drawnAgain(page, last.entry) : undefined;
  const at = last && used && !isMoved(seat, page, last.entry, used) ? used : undefined;
  const ways = [
    // In the panel it opened itself.
    () => found.filter((el) => seat.actor.box?.el.contains(el)),
    () => (seat.among ? standsBy(seat, page, found, seat.among) : []),
    // In the part of the page it is at work in.
    () => (at ? beside(found, at) : []),
    // The only one it was shown: another agent opened the rest since.
    () => found.filter((el) => seat.ids.has(el)),
  ];
  for (const way of ways) {
    const some = way();
    if (some.length === 1) return some;
  }
  return found;
}

/** The list this step opened isn't there any more, as when the page draws that part anew: it is opened once more. */
function closedAgain({ from, opener, opens = 0 }: Step) {
  if (!opener || opens > 2) return false;
  return !opener.isConnected || (opener.ariaExpanded === "false" && performance.now() - from > DRAWS_MS);
}
/** Its row says what it did as the cursor set out for it. If not, another one may have been written there. */
const stays = ({ row, found }: Step) =>
  !row || (!!found && row.box.contains(found.entry.element) && row.box.textContent === row.text);
const rowAt = (box: HTMLElement | undefined) => box && { box, text: box.textContent };
/** The control a step is about. Else what to do first to get to it, or what to answer. */
function locate(
  state: PageState,
  seat: Seat,
  page: Look,
  step: Step,
  task: Act,
  again: boolean,
): Found | Aim | PageResult {
  const { command, on, among } = task;
  const own = (el: HTMLElement, place?: Place): Found => {
    const ref = refFor(seat, page, el, place);
    return { ref, entry: seat.refs.get(ref) ?? entryOf(page, el) };
  };
  if (step.list && "text" in command) {
    const kinds = ["option", "menuitem", "menuitemradio", "treeitem"];
    const options = named(page, "click", command.text).filter((el) => kinds.includes(page.kind(el)));
    const [option, more] = options;
    if (option && more && !isNamed(page, option, command.text)) return several(seat, page, options, command.text);
    if (option) return own(option);
    if (!closedAgain(step)) return missing(`The list of ${say(step.list)} has no ${say(command.text)}.`);
    step.list = step.found = undefined;
  }
  if (task.held) {
    if (seat.held?.id !== task.held) return reject("The page changed since the person's answer. Read it and go on.");
    step.picks = seat.held.picks;
    return seat.held;
  }
  if (again && !task.spot?.at && step.found && page.usable(step.found.entry.element) && stays(step)) return step.found;
  step.row = undefined;
  const looks = command.action === "read" || command.action === "scroll";
  if (on && step.known && page.usable(step.known) && isNamed(page, step.known, on)) {
    const its = ofLast(state, seat, page, [step.known], task);
    if (Array.isArray(its) && its.length) return own(step.known);
  }
  if (!on) {
    const entry = seat.refs.get(command.ref);
    if (!entry) return replaced();
    const el = task.reviewed ? entry.element : drawnAgain(page, entry);
    if (!el || !page.usable(el))
      return absent(state, seat, page, step, entry.label, el ? "That control can't be used now." : undefined);
    const listed = task.listed ? seat.listed?.get(command.ref) : undefined;
    if (listed && !(listed.box.contains(el) && listed.box.textContent === listed.text)) return stale();
    const other = looks || task.listed || task.reviewed ? undefined : elsewhere(seat, page, command.ref, el);
    if (other) return reject(other);
    step.row = rowAt(listed?.box ?? entry.row?.box);
    if (el === entry.element) return { ref: command.ref, entry };
    const next = { ...entry, ...entryOf(page, el) };
    seat.ids.set(el, command.ref);
    seat.refs.set(command.ref, next);
    return { ref: command.ref, entry: next };
  }
  const other = looks ? undefined : elsewhere(seat, page, among);
  if (other) return reject(other);
  const there = command.action === "drag" ? things(page, on) : named(page, command.action, on);
  const all = ofLast(state, seat, page, there, task);
  if (!Array.isArray(all)) return all;
  const menu = all.some((el) => isNamed(page, el, on)) ? undefined : menuAt(state, seat);
  const called = menu ? all.filter((el) => menu.contains(el)) : all;
  const exact = called.some((el) => isNamed(page, el, on));
  if (task.spot?.at && !exact) {
    // What the click there gave the focus to, for a key.
    const focused = command.action === "press" ? document.activeElement : null;
    const el =
      focused instanceof HTMLElement && focused !== document.body ? focused : controlAt(state, page, task.spot.at);
    return el ? own(el) : reject(`Nothing at ${on} can be used.`);
  }
  if (command.action === "set" && !exact) {
    const its = ofLast(state, seat, page, buttonsFor(page, on, command.text), task);
    if (!Array.isArray(its)) return its;
    const [button, more] = meant(seat, page, its, command.text, among);
    if (button && !more) {
      step.picks = on;
      return own(button);
    }
  }
  // One called just that in a part that is closed now, before what only holds the words.
  const kept = !exact && holder(state, page, on) !== undefined;
  // Nor in place of one called just that which can't be used for now.
  const isOff = !exact && !looks && page.off().some((el) => isNamed(page, el, on));
  const those = meant(seat, page, kept || isOff ? [] : called, on, among);
  const twice = repeats(state, seat, page, task, those);
  if (twice) return twice;
  const [el, ...others] = those;
  // What only holds the words may stand there from before: what its own click brings may be called just that.
  const awaited = state.recent.filter(
    ({ silent, by, at }) => silent && by === seat.actor && performance.now() - at < (busy() ? ANSWERS_MS : BRINGS_MS),
  );
  const wasThere = (one: HTMLElement) => {
    const name = controlKey(page.kind(one), page.label(one));
    return awaited.some(({ names }) => names.has(name));
  };
  if (el && !exact && !looks && !task.spot?.at && those.every(wasThere)) return waiting();
  if (el && !others.length && command.action !== "read") {
    if (called.length < 2) return own(el);
    step.row = rowAt(rowIn(page, el));
    return own(el, page.place(el));
  }
  // To read, all called just that, or the place that says just that, before what only holds the words.
  if (command.action === "read") {
    const place = those.some((one) => isNamed(page, one, on)) ? undefined : wording(page, on, { only: true });
    const said = el || place ? place : wording(page, on);
    // Words of a text that is written in: its lines there, to the letter.
    const [text] = said ? page.all().filter((one) => isText(one) && one.contains(said)) : [];
    const lines = text ? placesOf([text], on).slice(0, 3).map(linesAround) : [];
    if (text && lines.length) {
      void seat.cursor.skim([said ?? text]);
      const name = `${say(page.label(text))} (${refFor(seat, page, text)})`;
      return success(`${name} has ${say(on)} here:\n${lines.join("\n…\n")}`, { next: seat.next });
    }
    if (said) return readAround(seat, page, said, [], on);
    if (el) return readAll(seat, page, those);
  }
  if (el) return several(seat, page, those, on);
  // The page may still be about to draw it.
  if (among && called.length && !kept && !isOff)
    return missing(`The page has ${called.length} called ${say(on)}, and no ${among}.`);
  const none = absent(state, seat, page, step, on);
  const so = command.action === "click" && "missing" in none && none.missing && flipped(state, page, on);
  return so ? success(so, { next: seat.next, already: true }) : none;
}
/** Who wrote where last, and what this agent used. */
function handsOf({ wrote, clicks }: PageState, page: Look, seat: Seat) {
  const lastIn = (el: HTMLElement) => {
    const put = wrote.get(el);
    return put && { by: put.seat.actor, at: put.at };
  };
  const used = (el: HTMLElement, before: number) => {
    const click = clicks.get(controlKey(page.kind(el), page.label(el)));
    const [put, last] = [lastIn(el), click?.el === el && click.seat === seat ? click.at : before];
    return last < before || (put?.by === seat.actor && put.at < before);
  };
  return { wrote: lastIn, used };
}
/**
 * Of these the ones that this agent's last click brought, or that have nothing to do with it. While there are only those
 * of another one of its list, what to answer.
 */
function ofLast(
  state: PageState,
  seat: Seat,
  page: Look,
  found: HTMLElement[],
  { on = "", among }: Pick<Act, "on" | "among">,
) {
  if (among && (NTH.test(among) || HANDLE.test(among))) return found;
  const { actor, looked } = seat;
  const { stage, whose } = state;
  const hands = { among, ...handsOf(state, page, seat) };
  const is = found.map((el) => whose.of(actor, page, el, hands));
  const its = found.filter((_, i) => is[i] === "its");
  if (its.length > 1 && !among) {
    // The one that came with that click, as the question whether to delete has a “Delete” too.
    const [came, ...others] = its.filter((el) => whose.brought(actor, page, el));
    if (came && !others.length) return [came];
  }
  if (its.length || !found.length) return its;
  // What a colleague turned is turned back first, unless this agent clicked another one since.
  const off = found.map((el) => stage.lost(actor, pieceOf(page, el)) ?? stage.displaced(actor, pieceOf(page, el)));
  if (off.some((piece) => piece && !whose.isDue(actor, piece.el))) return found;
  if (is.includes("later")) return waiting();
  const [last, taken] = [whose.last(actor), whose.taken(actor)];
  // It saw the page as that is, after all that was clicked there.
  if (!last || looked > whose.since(taken ?? last)) return found;
  const by = say(controlOf((taken ?? last).name)[1]);
  if (taken)
    return reject(
      `${by}, which you had clicked, isn't what the page shows any more: somebody else clicked another one of that list. Nothing was done. Click it again and go on, in the same call.`,
    );
  return missing(
    `What came with your click on ${by} has no ${say(on)} yet, and the one on the page is of another one of that list. Nothing was done.`,
    { kept: true },
  );
}
/** It names the button it just clicked once more, and no longer by its row: that is for the one still to come. */
function repeats(
  { whose }: PageState,
  seat: Seat,
  page: Look,
  { command, on = "", among, spot }: Act,
  those: HTMLElement[],
) {
  const { actor, last, looked } = seat;
  if (command.action !== "click" || among || spot?.at || !last || last.just === on || looked >= last.at) return;
  const is = whose.repeats(actor, page, last.entry.element, on, those);
  if (is === "its") return;
  if (is === "later") return waiting();
  const why = those.includes(last.entry.element)
    ? `Nothing came of your click on ${say(on)} yet, so it isn't clicked once more.`
    : `The ${say(on)} that is there now is of another one of that list, so it isn't clicked.`;
  const but = "If that is what you want, name it with @ and words of its row.";
  if (is === "gone") return reject(`The one you clicked is gone, and the page asked nothing. ${why} ${but}`);
  return missing(`${why} ${but}`, { kept: true });
}
/** What is clicked to close it is there under the name that opens it, or the other way round: it is so already. */
function flipped({ flips }: PageState, page: Look, on: string): string | undefined {
  const other = flips.get(plain(on));
  const el = other && page.all().find((one) => plain(page.label(one)) === other);
  return el ? `${say(on)} isn't there and ${say(page.label(el))} is, so that is done already.` : undefined;
}
function several(seat: Seat, page: Look, those: HTMLElement[], on: string): PageResult {
  const list = those.slice(0, 8).map((o) => {
    const { inside, after } = page.around(o, those);
    const where = [inside && ` in ${JSON.stringify(inside)}`, after && ` after ${JSON.stringify(after)}`];
    const ref = tell(seat, page, o, inside || after);
    isTold(seat, page, [ref]);
    return `${ref} ${page.kind(o)}${where.join("")}`;
  });
  const text = `${those.length} controls are named ${say(on)}. Add @ and words that only the one you mean stands by, or @ 2nd, or use its handle:\n${list.join("\n")}`;
  return { ok: false, text, unnamed: true };
}
/** The control at a point of the window, or what is there when that is none. None: what is there isn't to be used. */
function controlAt({ chip }: PageState, page: Look, at: Point): HTMLElement | undefined {
  const there = elementAt(at, chip);
  const el = there?.closest<HTMLElement>(CONTROLS) ?? there;
  return el && page.usable(el) && !el.matches("iframe,frame,fencedframe,object,embed") ? el : undefined;
}

/** One of several alike that each open the same, as the items of a list that fill one panel. */
function alike(page: Look, el: HTMLElement) {
  const drawn = (one: HTMLElement) =>
    [describe(page, one).family, one.classList[0], one.ariaExpanded === null, one.ariaHasPopup].join();
  const like = drawn(el);
  return page.all().some((other) => other !== el && drawn(other) === like);
}

/** A control that isn't there: what brings it, as far as this page has shown or this site is known. */
function absent(state: PageState, seat: Seat, page: Look, step: Step, on: string, why?: string): Aim | PageResult {
  const label = /"(.+)"$/.exec(on)?.[1] ?? on;
  const { actor } = seat;
  const { stage, recent } = state;
  // Its menu was closed for that: it is written first, and then opened again.
  const again = step.closed && seat.over.size && !stage.menuOf(actor) ? overwritten(state, seat, page) : undefined;
  if (again) return again;
  const [off, other] = page.off().filter((el) => isNamed(page, el, label));
  if (off && !other) return whileOff(state, seat, page, step, off);
  const now = performance.now();
  const waited = now - step.from;
  // A menu of its own that is open still has to draw it, and one click more on what opened that would close it.
  const open = stage.menuOf(actor) && actor.box?.by;
  const closes = (el: HTMLElement) => open === controlKey(page.kind(el), page.label(el));
  const may = (el: HTMLElement | undefined) =>
    el && untried(state, seat, step, el) && !isOn(el) && !closes(el) && page.usable(el) && harmless(page, el)
      ? el
      : undefined;
  const opener = holder(state, page, label);
  const shows = opener && (opener.entry.shows || stage.isMenu(keyOf(opener.entry)));
  // One of several alike showed it: this agent's own of those does too, and no other.
  const like = shows ? stage.held(actor, describe(page, opener.el))?.el : undefined;
  const opens =
    (step.closed && drawnAgain(page, step.closed.by)) ??
    like ??
    (shows && !alike(page, opener.el) ? opener.el : undefined);
  // It has just clicked it, and what that brings is still to come: one click more would do it twice.
  const due = (el: HTMLElement) =>
    recent.some(({ silent, by, opener }) => silent && by === actor && drawnAgain(page, opener) === el);
  if (opener && due(opens ?? opener.el)) return waiting();
  // Else what it chose last and somebody else turned off, and nothing before that: each click on the way there takes a
  // place from the others.
  const own = stage.held(actor)?.el;
  const away = stage.isAway(actor);
  step.away ||= away;
  // Its tab is there again once the part that holds it was opened.
  const its = !step.tried.size || (own && (step.away || step.tried.has(own)));
  const back = may(opens) ?? (its ? may(own) : undefined);
  const read = [...seat.refs.values()].some((entry) => plain(entry.label) === plain(label));
  const brings = back ?? (read || away ? shownBy(state, seat, page, step, read) : undefined);
  if (brings) return first(state, seat, page, step, brings);
  if (state.known && waited > DRAWS_MS) {
    const names = new Map(page.all().map((el) => [controlKey(page.kind(el), page.label(el)), el]));
    const way = wayTo(state.known, new Set(names.keys()), label);
    const el = may(way ? names.get(way) : undefined);
    if (el && due(el)) return waiting();
    if (el && !alike(page, el)) return first(state, seat, page, step, el);
  }
  const over = cover(state);
  if (over && step.uncovered !== over) {
    if (step.over?.el !== over) step.over = { el: over, at: now, free: now };
    const owners = [...stage.actors].filter(({ box }) => box?.el.contains(over));
    const theirs = owners.some((a) => a !== actor && a.until > now) && now - step.over.at < 3_000;
    if (theirs) step.over.free = now;
    // Its own may still be drawing what it holds. Any other is still to be told whose it is, or on its way out: many a
    // menu goes only a moment after somebody chose from it.
    if (theirs || (now - step.over.free < DRAWS_MS && (!owners.length || owners.includes(actor)))) {
      stage.stillWaits(actor, now);
      return waiting();
    }
    if (over.matches(MENUS)) {
      step.uncovered = over;
      doing(state);
      keyed(over, "Escape", page);
      return waiting();
    }
  }
  const showed = state.seats.size > 1 ? state.inside.get(plain(label)) : undefined;
  if (opener === undefined && showed) {
    // Somebody else has their own there now, and what is called much the same in it is theirs.
    const text = `${say(on)} isn't on the page now, and neither is ${say(showed.label)}, which showed it before: get back to that first, in the same call.`;
    return missing(text, { kept: true });
  }
  if (opener === undefined) {
    const drawing = state.drawings.called(label)?.name;
    if (drawing) return missing(`${say(drawing)} is a drawing. Name a cell of it: 5,3 @ ${drawing}.`, { kept: true });
    const drawings = cellIn(on) ? state.drawings.all().map(({ name }) => say(name)) : [];
    if (drawings.length)
      return missing(
        `${say(on)} is no control, and no cell of a drawing of that name. The drawings here: ${drawings.join(", ")}.`,
        { kept: true },
      );
    const of = seriesOf(on);
    const series = !!of && page.all().some((el) => seriesOf(page.label(el)) === of);
    return missing(why ?? `No control is named ${say(on)}.`, { series });
  }
  const by = opener && say(opener.entry.label);
  const where = !opener
    ? "is in more than one closed part of the page. Open the one you mean first, in the same call"
    : shows
      ? `isn't on the page now: ${by} showed it before`
      : `isn't on the page now: it came with a click on ${by}. If that adds something each time, select what shows it instead, in the same call`;
  return missing(`${say(on)} ${where}.`, { kept: true });
}
/**
 * It stands there and can't be used for now. No panel is opened for it: what this agent had selected or written for it,
 * and somebody else changed since, is put back.
 */
function whileOff(state: PageState, seat: Seat, page: Look, step: Step, el: HTMLElement): Aim | PageResult {
  const { stage } = state;
  const lost = stage.lost(seat.actor, pieceOf(page, el));
  if (lost && untried(state, seat, step, lost.el) && harmless(page, lost.el))
    return first(state, seat, page, step, lost.el);
  const again = seat.over.size && !stage.menuOf(seat.actor) ? overwritten(state, seat, page) : undefined;
  // A playhead goes where its field says once that is left, and only there can the clip be split.
  if (!again && goesFromField(seat, el)) return waiting();
  return again ?? missing(`${say(page.label(el))} is there and can't be used now: it is disabled.`, { kept: true });
}

/** What a switch is given to be on, and to be off. */
const ON =
  /^(1|on|yes|true|checked|selected|enabled|active|pressed|sim|s[ií]|(lig|ativ|activ|habilit|marc|selecion|seleccion)ad[oa]|ativ[oa]|activ[oa])$/i;
const OFF =
  /^(0|off|no|false|unchecked|unselected|deselected|disabled|inactive|unpressed|n[ãa]o|(deslig|desativ|desactiv|desabilit|deshabilit|desmarc|apag)ad[oa]|inativ[oa]|inactiv[oa])$/i;
const turnsOn = (text: string) => ON.test(text.trim());
const turnsOff = (text: string) => OFF.test(text.trim());
/** What a step would write is there: a setting all of the page shares, which a colleague had just set the same. */
function holdsJust(el: HTMLElement, text: string) {
  if (el instanceof HTMLSelectElement) return plain(el.selectedOptions[0]?.label ?? "") === plain(text);
  return "value" in el && typeof el.value === "string" && el.value.trim() === text.trim();
}

/**
 * In a shared tab the page may stand on what somebody else selected since this agent looked: a field that holds other
 * words than it saw is no longer the one it means. Said once, so it can still write there if it does. A field a
 * colleague wrote in, with nothing selected that it may be of, is one for everybody, as a playhead.
 */
function movedOn(state: PageState, seat: Seat, page: Look, piece: Piece<HTMLElement>, adds: boolean) {
  const { el } = piece;
  const { stage, wrote } = state;
  const name = `${page.kind(el)} ${page.label(el)}`;
  // Drawn again for what is selected now, it is another element. One called the same elsewhere is another field.
  const drawn = [...seat.saw].find(([old, was]) => was.name === name && !old.isConnected && mayBe(el, old));
  const [saw, now] = [(seat.saw.get(el) ?? drawn?.[1])?.holds, heldIn(page, el)];
  if (saw === undefined || saw === now || state.seats.size < 2) return;
  const last = wrote.get(el);
  const theirs = last && last.seat !== seat && last.at > seat.looked;
  const put = theirs && last.text !== undefined && holdsJust(el, last.text);
  const turned = stage.turned(seat.actor, piece, seat.looked, put ? { by: last.seat.actor, at: last.at } : undefined);
  // More goes in it whatever others wrote there, unless they selected something else that it is of.
  if (adds && !turned) return;
  if (isText(el) && saw && !turned) {
    seat.saw.clear();
    return `${say(page.label(el))} holds other words than when you looked, and set would take them away. Nothing was written. Use add to put yours at its end, or replace to change just the words you mean.`;
  }
  if (stage.isShared(piece) || (theirs && !turned)) return;
  seat.saw.clear();
  const own = stage.own(seat.actor);
  const mine = own && page.usable(own) && say(page.label(own));
  const back = mine ? `Click ${mine} again if that is yours, or select what is,` : "Select what is yours";
  return `${say(page.label(el))} holds${now.slice(0, 200) || " nothing"} now, and it held${saw.slice(0, 200) || " nothing"} when you looked: somebody else selected or changed something here. Nothing was written. ${back} and then write, in the same call.`;
}
