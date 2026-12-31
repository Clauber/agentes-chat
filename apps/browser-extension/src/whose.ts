import { holdsWords, LISTED, type Look, loose, NAMES, typed } from "./dom";
import { isDelete } from "./risk";
import { pieces, ROWS } from "./rows";
import { controlKey, controlOf } from "./site-map";
import { familyOf } from "./stage";

/**
 * A click on one of a list brings what is that one's: the fields of its row, or the one form beside the list for
 * whichever was clicked last. Until that is there, what stands under the same names is of the one before, and what is
 * written in it ends up there. No page says so: it is told from what came with the clicks on others of that list, and
 * from the words by it.
 */

/** A click: itself and all it was in, as many a click takes away what was clicked. */
type Click = { by: object; el: HTMLElement; at: number; path: Element[]; answered?: boolean };
/** One with the page right before it. */
export type Picked = {
  by: object;
  el: HTMLElement;
  /** What the page calls it. */
  name: string;
  /** Nothing else was called so: it is one of its list by its own name, and no button that every row has. */
  alone: boolean;
  at: number;
  /** Itself and all it was in: many a click takes away what was clicked. */
  path: Element[];
  /** All the controls there were, with what each held, and what they were called. */
  had: WeakMap<HTMLElement, string>;
  names: Set<string>;
  /** The last of these, on a page so long that there were more. */
  end?: HTMLElement;
  /** The list it is on and its own part of that, as far as the page shows one, and how many of these there were. */
  list?: Element;
  item?: Element;
  items?: number;
  /** What the controls on that list were called. */
  listed: Set<string>;
  /** The page did something with it since, and not only said that it is at work. */
  answered?: boolean;
  /** And this it did with the one clicked itself: it is on now. What that is to show may still come. */
  turned?: boolean;
  /** Where else on the page something changed with it: many a part that shows what is selected was there before. */
  changed: Element[];
  /** What holds something there and changed: a field, or a button that is on. */
  filled: Element[];
};
/** What agents did in the fields: who `wrote` in one last, and whether this agent `used` one before that moment. */
type Hands = {
  wrote: (el: HTMLElement) => { by: object; at: number } | undefined;
  used: (el: HTMLElement, before: number) => boolean;
};
/** Where two clicks part: the list they are both on, and the item of each. */
type Fork = { list: Element; one: Element; other: Element };
/** `later`: that isn't known yet. */
export type Verdict = "its" | "later" | "other";
/** What was made out, by what it was about. */
type Known = { by: Map<unknown, Known>; is?: { it: unknown } };
const newKnown = (): Known => ({ by: new Map() });

/** What a click brings may take this long, and this long where nothing says that it is still to come. */
const BRINGS_MS = 2_000;
const UNSAID_MS = 1_000;
/** What changes only itself does so with the click. */
const AT_ONCE_MS = 50;
const KEPT = 24;
/** So many places that changed say which part of the page did. */
const PLACES = 8;
/** Of a long list only so many are read. */
const LIKES = 200;
const LETTER = /\p{L}/u;
const FIELDS = "input,select,textarea";
const SEARCHES = '[type="search"],[role="searchbox"],[role="search"] *';
const SEARCH = /^(search|find|filter|buscar?|pesquisar?|procurar?|filtrar?|filtro|rechercher?|suchen?|cerca)\b/i;
/** What is written here is of no thing that is selected. */
const isSearch = (page: Look, el: HTMLElement) => el.matches(SEARCHES) || SEARCH.test(page.label(el));

/** It wasn't there before that click. */
function isNew({ had, end }: Picked, el: HTMLElement) {
  const { DOCUMENT_POSITION_DISCONNECTED: APART, DOCUMENT_POSITION_FOLLOWING: AFTER } = Node;
  return !had.has(el) && !(end && end.compareDocumentPosition(el) & (APART | AFTER));
}

function over(el: Element): Element | null {
  const root = el.parentElement ? null : el.getRootNode();
  return root instanceof ShadowRoot ? root.host : el.parentElement;
}
function pathOf(el: Element) {
  const path = [el];
  for (let up = over(el); up; up = over(up)) path.push(up);
  return path;
}
/** The part of the page that holds this one and none of those. */
function apart(el: Element, from: Element[]) {
  let part = el;
  for (let up = over(el); up && !from.includes(up); up = over(up)) part = up;
  return part;
}
const alike = (a: Element, b: Element) => a.localName === b.localName && a.classList[0] === b.classList[0];
/** Surely another one of the list that this item is on. */
const isRow = (one: Element, item: Element) => alike(one, item) && (one.matches(ROWS) || !!one.classList.length);
/** The others that stand beside it, drawn alike. */
const likes = (item: Element) =>
  Array.from(item.parentElement?.children ?? [])
    .filter((one) => one !== item && alike(one, item))
    .slice(0, LIKES);
const howMany = (list: Element, item: Element) => Array.from(list.children).filter((one) => alike(one, item)).length;
/** Whether the box that `opener` brought up may be the only one, which goes to this one with a click on it. */
export function mayTake(el: Element, box: Element, opener: Element) {
  // Its row went with it: that was all it did, and the box says so.
  if (!opener.isConnected && opener.parentElement) return false;
  let [item, own]: [Element | null, Element | null] = [opener, el];
  if (opener.isConnected || box.parentElement?.querySelector(FIELDS))
    while (item && own && !item.contains(box)) [item, own] = [item.parentElement, own.parentElement];
  else {
    // A button came in the place of that one, and no form that may be the only one: their rows are where the two part.
    item = box;
    while (item?.parentElement && !item.parentElement.contains(el)) item = item.parentElement;
    while (own && own.parentElement !== item?.parentElement) own = own.parentElement;
  }
  if (!item || !own || own.contains(box) || !alike(own, item)) return true;
  // It has one of its own, open or not, just where the other one has that.
  const way: number[] = [];
  for (let at = box; at !== item; at = at.parentElement as Element)
    way.unshift(Array.prototype.indexOf.call(at.parentElement?.children, at));
  const its = way.reduce<Element | undefined>((at, i) => at?.children[i], own);
  return !its || !alike(its, box);
}
const keyOf = (page: Look, el: HTMLElement) => controlKey(page.kind(el), page.label(el));
const likeOf = ({ el }: Picked) => `${el.localName} ${el.classList[0] ?? ""}`;

/** The words that one item of a list has and another one hasn't. */
function tells(one: Element, other: Element) {
  const those = pieces(other as HTMLElement);
  return pieces(one as HTMLElement).filter((words) => LETTER.test(words) && !those.includes(words));
}
/** The words that only one of these has, with the one. A number alone is how many or how much. */
function owners(items: Iterable<Element>) {
  const by = new Map<string, Element | undefined>();
  for (const item of items)
    for (const words of pieces(item as HTMLElement))
      if (LETTER.test(words)) by.set(words, by.has(words) ? undefined : item);
  return by;
}
/** Where one stands, by what it is in. */
const shapeOf = (path: Element[]) => path.map(({ localName }) => localName).join(" < ");
/** How many stand in a part just as this one does in its own, by the elements down to it. */
function count(part: Element, way: string[]): number {
  const [first, ...rest] = way;
  if (!first) return 1;
  return Array.from(part.children).reduce((all, one) => all + (one.localName === first ? count(one, rest) : 0), 0);
}
/** The list one is on that is called as no other is: the next part of the page that has others next to its own, alike. */
function listOf(path: Element[]) {
  for (const [i, item] of path.entries()) {
    const way = path
      .slice(0, i)
      .map(({ localName }) => localName)
      .reverse();
    const own = count(item, way);
    const isLike = (one: Element) => one !== item && one.localName === item.localName && count(one, way) === own;
    const list = item.parentElement;
    if (list && Array.from(list.children).slice(0, LIKES).some(isLike)) return { item, list };
  }
}
/** The list was drawn anew between these: another element in the same place, with some of the same on it. */
const isAnew = (a: Picked, b: Picked) =>
  !(a.list?.isConnected && b.list?.isConnected) &&
  shapeOf(a.path) === shapeOf(b.path) &&
  [...a.listed].some((name) => b.listed.has(name));
function fork(a: Picked, b: Picked): Fork | undefined {
  const [{ item: one }, { item: other, list }] = [a, b];
  if (a.name === b.name) {
    const at = a.path.findIndex((part) => b.path.includes(part));
    const [own, both] = [a.path[at - 1], a.path[at]];
    const its = both && b.path[b.path.indexOf(both) - 1];
    if (!both || !own || !its) return;
    if (own === one || own.isConnected || !isAnew(a, b)) return { list: both, one: own, other: its };
  } else if (!a.alone || !b.alone) return;
  if (!a.list || !list || !one || !other || one === other) return;
  if (a.list === list || isAnew(a, b)) return { list, one, other };
}
/** The same item of its list, drawn again or not. */
function isSame(a: Picked, b: Picked) {
  if (a.el === b.el || (a.name === b.name && a.alone && b.alone)) return true;
  const at = a.name === b.name && !b.had.has(a.el) ? fork(a, b) : undefined;
  return !!at && !tells(at.one, at.other).length && !tells(at.other, at.one).length;
}
const goWith = (a: Picked, b: Picked) => isSame(a, b) || !!fork(a, b);

const fieldsIn = (part: Element) => Array.from(part.querySelectorAll<HTMLElement>(FIELDS));
const valueIn = (el: HTMLElement) =>
  el instanceof HTMLSelectElement ? el.selectedOptions[0]?.label : typed(el) ? el.value : undefined;
/** What is written in the fields of a part. */
const valuesIn = (page: Look, part: Element) =>
  fieldsIn(part).flatMap((el) => {
    const value = valueIn(el);
    return value && page.usable(el) ? value : [];
  });
const everything = (page: Look, part: Element) => [page.plainText(part, 4_000), ...valuesIn(page, part)].join("\n");
const headings = (page: Look, part: Element) =>
  Array.from(part.querySelectorAll('h1,h2,h3,h4,legend,[role="heading"]'), (head) => page.plainText(head, 200)).join(
    "\n",
  );
/** Whether a part of the page says that it is of that: in a heading, a field or a text by itself. “Saved Ana” is no such. */
function titled(page: Look, part: Element) {
  const said = new Map<Element, string>();
  const texts = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const { data, parentElement: up } = texts.currentNode as Text;
    if (up && data.trim() && !up.closest(`script,style,select,textarea,${NAMES}`))
      said.set(up, `${said.get(up) ?? ""}${data}`);
  }
  const isPart = (el: Element) => el !== part && !!el.parentElement && said.has(el.parentElement);
  const alone = [...said].flatMap(([el, text]) => (isPart(el) ? [] : text));
  const all = new Set([...alone, ...valuesIn(page, part)].map(loose));
  const heads = headings(page, part);
  return (words: string) => all.has(loose(words)) || holdsWords(heads, words);
}

const LOADS =
  '[aria-busy="true"],[role="progressbar"],[class*="load" i],[class*="spin" i],[class*="progress" i],[class*="skelet" i]';
const AT_WORK = /(?:…|\.\.\.)\s*$/;
/** What a button says of itself once it was turned. */
const TURNS = ["aria-pressed", "aria-checked", "aria-selected"];
const isTurn = ({ target, attributeName }: MutationRecord, { el }: Picked) =>
  target === el && TURNS.includes(attributeName ?? "");
const isTurned = (el: HTMLElement) => TURNS.some((name) => el.getAttribute(name) === "true");
const HOLDERS = `${FIELDS},${TURNS.map((name) => `[${name}]`)}`;
/** What holds something and was drawn with this change, or went on or off with it. */
function holderIn({ target, attributeName, addedNodes }: MutationRecord) {
  if (target instanceof Element && TURNS.includes(attributeName ?? "")) return target;
  for (const node of addedNodes) {
    const one = node instanceof Element && (node.matches(HOLDERS) ? node : node.querySelector(HOLDERS));
    if (one) return one;
  }
}
const saidIn = (nodes: NodeList) => Array.from(nodes, (node) => node.textContent?.trim() ?? "").join(" ");
const placeOf = ({ target }: MutationRecord) => (target instanceof Element ? target : target.parentElement);
/** The smallest part of the page that holds this and what was clicked. */
const around = ({ path }: Click, at: Element) => path.find((part) => part.contains(at));
/** Whether a change of the page can be what a click did. `others`: what others clicked that it may be of as well. */
function answers(change: MutationRecord, pick: Picked, others: Click[]) {
  const { el, path, list, item } = pick;
  const { type, addedNodes, removedNodes } = change;
  const at = placeOf(change);
  if (!at || el.contains(at)) return false;
  const isIn = !!item && item !== el && item.contains(at);
  if (!isIn && list?.contains(at) && at !== list && item && alike(apart(at, [list]), item)) return false;
  // It is what the click nearest to it did. Where that says nothing, only what is in one's own item is sure.
  const part = around(pick, at);
  const isTheirs = (other: Click) => {
    const its = around(other, at);
    return its === part ? !other.answered : !!its && !!part?.contains(its);
  };
  if ((item && !isIn && others.some(isTheirs)) || at.closest(LOADS)) return false;
  // What is around it is marked as well.
  if (type === "attributes") return !path.includes(at);
  if (type === "characterData") return true;
  // It made way for something that says that it is at work.
  if (Array.from(removedNodes).some((node) => node.contains(el) && !(item && node.contains(item)))) return false;
  const [now, was] = [saidIn(addedNodes), saidIn(removedNodes)];
  return now.trim() !== was.trim() && !AT_WORK.test(now);
}
/** It stands in a part of the page that changed with that click, and isn't on that list itself. */
function shows({ changed, list, path }: Picked, el: Element) {
  if (!list || !changed.length || list.contains(el)) return false;
  const part = apart(el, path);
  return changed.some((at) => part.contains(at));
}

/** That click drew this control, or put other values by it. What else changed there may be a note, or how many there are. */
function fills(pick: Picked, el: HTMLElement) {
  const part = apart(el, pick.path);
  return isNew(pick, el) || pick.filled.some((at) => part.contains(at));
}

export class Whose {
  /** The last first. */
  private picks: Picked[] = [];
  /** The last click on what changes only itself, which it does at once. */
  private plain?: Click;
  /** Buttons alike to these show nothing of what a click on them did. */
  private silent = new Set<string>();
  /** Names that stand there whatever is clicked, as that of whoever is signed in. */
  private still = new Set<string>();
  /** All the controls of a long list ask the same: on the page as it is at one moment that is made out once (`once`). */
  private known: Known & { page?: Look } = newKnown();
  private words?: { of: Picked; at: Picked; by: Map<string, Element | undefined>; own?: Element; rivals: Set<Element> };

  private once<T>(page: Look, about: unknown[], work: () => T): T {
    if (this.known.page !== page) this.known = { page, ...newKnown() };
    let known: Known = this.known;
    for (const one of about) {
      const next = known.by.get(one) ?? newKnown();
      known.by.set(one, next);
      known = next;
    }
    known.is ??= { it: work() };
    return known.is.it as T;
  }

  /** When this agent clicked last, and what. */
  last = (by: object) => this.picks.find((pick) => pick.by === by);
  /** It is gone with the part of its list that it stood in, and that wasn't only drawn anew. */
  went(by: object) {
    const { el, item, list, items = 0 } = this.last(by) ?? {};
    return !!item && !!list && item !== el && !item.isConnected && howMany(list, item) < items;
  }
  /** It is of what that agent clicked last (`clicked`), whatever others click: in the same row, or what that brought. */
  isBy(page: Look, el: HTMLElement, clicked: Element, by: object) {
    const { el: last, item } = this.last(by) ?? {};
    return last === clicked && ((item !== last && !!item?.contains(el)) || this.brought(by, page, el));
  }
  /** What this agent clicked last is another one than this, and is still to bring something. */
  isDue(by: object, but: Element) {
    const last = this.last(by);
    return !!last && last.el !== but && this.isAwaited(last);
  }
  /** The list that was on, while nothing came of that. */
  awaits(by: object) {
    const last = this.last(by);
    return last?.answered ? undefined : (last?.list as HTMLElement | undefined);
  }
  /** When anybody clicked last in the list this one was clicked in. */
  since = (pick: Picked) => this.picks.find((one) => goWith(one, pick))?.at ?? pick.at;
  /** What this agent had clicked, once a colleague clicked another one of that list. */
  taken(by: object): Picked | undefined {
    const had = new Set<Picked>();
    for (const pick of this.picks) {
      const own = pick.by !== by && this.at(by, pick);
      if (!own || had.has(own)) continue;
      if (own.at < pick.at && !isSame(own, pick)) return own;
      had.add(own);
    }
  }
  /** Whether it is at that one again, or went on to another one. None: a colleague still has the place. */
  isBack(by: object, was: Picked): boolean | undefined {
    const now = this.at(by, was);
    if (now && !isSame(now, was)) return false;
    return now && now !== was && !this.taken(by) ? true : undefined;
  }
  /** It clicked that one again only now: what the page shows of it may still be the one before. */
  isComing(by: object, was: Picked) {
    const now = this.at(by, was);
    return !!now && performance.now() - now.at < UNSAID_MS;
  }
  /** What this agent clicked last of the list that one is in. */
  private at = (by: object, pick: Picked) => this.picks.find((one) => one.by === by && goWith(pick, one));
  /**
   * The name of what another agent clicked in the list this one is on, where the page was seen to show one of those at a
   * time: in fields that were there before, or in a part that says which one it is of. One in its own row takes no place
   * from others.
   */
  rival(by: object, page: Look, el: HTMLElement): string | undefined {
    const on = this.picks.filter(
      ({ by: other, list, item, changed }) =>
        other !== by && changed.length && list?.contains(el) && el !== list && !item?.contains(el),
    );
    const own = on.length ? listOf(pathOf(el)) : undefined;
    return on.find(({ alone, list, item, changed: [at], filled, path }) => {
      if (!alone || !item || !at || own?.list !== list || item.contains(at)) return false;
      if (filled.some((one) => !list?.contains(one))) return true;
      const says = titled(page, apart(at, path));
      return [...owners([item, ...likes(item)])].some(([words, one]) => one === item && says(words));
    })?.name;
  }

  /** Right before a click. `controls`: all there are, with their `names` and what they hold. */
  clicks(
    by: object,
    page: Look,
    el: HTMLElement,
    controls: Map<HTMLElement, { name: string; holds: string }>,
    names: Set<string>,
  ) {
    const name = keyOf(page, el);
    const same = [...controls].flatMap(([one, control]) => (one !== el && control.name === name ? one : []));
    const had = new WeakMap([...controls].map(([one, { holds }]) => [one, holds]));
    const [alone, at, path] = [!same.length, performance.now(), pathOf(el)];
    const end = controls.size > LISTED ? [...controls.keys()].at(-1) : undefined;
    const pick: Picked = { by, el, name, alone, at, path, had, names, end, changed: [], filled: [], listed: new Set() };
    // All up to the nearest other one of its name.
    pick.item = path[path.findIndex((part) => same.some((one) => part.contains(one))) - 1] ?? listOf(path)?.item;
    pick.list = pick.item && path[path.indexOf(pick.item) + 1];
    if (pick.list && pick.item) {
      pick.items = howMany(pick.list, pick.item);
      for (const [one, control] of controls) if (pick.list.contains(one)) pick.listed.add(control.name);
    }
    this.picks = [pick, ...this.picks].slice(0, KEPT);
    this.known = newKnown();
  }

  /** Right before a click on what changes only itself. */
  touches(by: object, el: HTMLElement) {
    this.plain = { by, el, at: performance.now(), path: pathOf(el) };
  }

  /** Something changed on the page. `isOwn`: it does that by itself all the time. */
  changes(all: MutationRecord[], isOwn: (change: MutationRecord) => boolean) {
    const now = performance.now();
    const recent = this.picks.filter(({ at }) => now - at < BRINGS_MS);
    const open: Click[] = recent.filter(({ answered }) => !answered);
    if (this.plain && now - this.plain.at < AT_ONCE_MS) open.push(this.plain);
    this.plain = undefined;
    const answered = recent.filter((pick) => {
      pick.turned ||= all.some((change) => isTurn(change, pick));
      const others = open.filter(({ by }) => by !== pick.by);
      return this.finds(pick, all, others, isOwn) && !pick.answered;
    });
    for (const pick of answered) pick.answered = true;
  }
  /** What of this a click did, and where on the page. */
  private finds(pick: Picked, all: MutationRecord[], others: Click[], isOwn: (change: MutationRecord) => boolean) {
    const { changed, filled } = pick;
    let any = false;
    for (const change of all) {
      if (any && changed.length >= PLACES) break;
      const at = answers(change, pick, others) && !isOwn(change) && placeOf(change);
      if (!at) continue;
      any = true;
      if (!changed.includes(at)) changed.push(at);
      const holder = holderIn(change);
      if (holder && !filled.includes(holder)) filled.push(holder);
    }
    return any;
  }
  /** What changes on the page without its telling: the same fields hold what another one has, and a box is ticked. */
  private looks(page: Look, pick: Picked, el: HTMLElement, wrote: Hands["wrote"]) {
    const { had, at, path, list, changed, filled } = pick;
    const isOther = (one: HTMLElement) =>
      had.has(one) && had.get(one) !== page.holds(one) && (wrote(one)?.at ?? 0) < at;
    pick.turned ||= isOther(pick.el);
    pick.answered ||= el.matches(FIELDS) && isOther(el);
    if ((pick.answered && filled.length) || !list || list.contains(el)) return;
    const part = apart(el, path);
    const others = this.once(page, ["others", pick, part], () =>
      fieldsIn(part).filter((one) => isOther(one) && page.usable(one)),
    );
    for (const one of others.slice(0, PLACES))
      for (const all of [changed, filled]) if (!all.includes(one)) all.push(one);
    pick.answered ||= !!others.length;
  }
  /** Other clicks on its list did more than turn on what was clicked. */
  private shows = (pick: Picked) => this.picks.some((one) => one !== pick && one.answered && goWith(one, pick));
  /** `part`: and in this one, where clicks on its list were seen to show what they did. */
  private isAnswered = (pick: Picked, part?: Element) =>
    (!!pick.answered && (!part || pick.changed.some((at) => part.contains(at) || at.contains(part)))) ||
    (!!pick.turned && !this.shows(pick));
  /** Nothing came of that click yet, and buttons alike do show what comes of them, as far as anybody knows. */
  private isAwaited(pick: Picked) {
    if (this.isAnswered(pick) || this.silent.has(likeOf(pick))) return false;
    if (performance.now() - pick.at < UNSAID_MS) return true;
    this.silent.add(likeOf(pick));
    return false;
  }

  /** It is in the part of another one of the list that was clicked: no doing of that click. */
  private isBeside(pick: Picked, el: HTMLElement) {
    const { list, item } = pick;
    if (!list || !item || el === list || !list.contains(el) || item.contains(el)) return false;
    // Its own part was drawn anew, and this came since.
    if (!item.isConnected && isNew(pick, el)) return false;
    return isRow(apart(el, [list]), item);
  }
  /** That click brought one of the same name: this one is still of what was clicked before. */
  private hasOwn(page: Look, pick: Picked, el: HTMLElement) {
    const [kind, name] = [page.kind(el), page.label(el)];
    return this.once(page, ["own", pick, kind, name], () => page.namesakes(kind, name).some((one) => isNew(pick, one)));
  }
  /** The clicks that led to a control, the last first: the one that brought it, the one that brought what that was on… */
  private led(page: Look, el: HTMLElement) {
    const led: Picked[] = [];
    const isBy = (pick: Picked, on: HTMLElement) =>
      (isNew(pick, on) || (shows(pick, on) && !this.hasOwn(page, pick, on))) && !this.isBeside(pick, on);
    for (let [on, picks]: [HTMLElement | undefined, Picked[]] = [el, this.picks]; on; ) {
      const at = picks.findIndex((pick) => on && isBy(pick, on));
      const pick = picks[at];
      if (pick) led.push(pick);
      [on, picks] = [pick?.el, picks.slice(at + 1)];
    }
    return led;
  }

  /** Whose words a part of the page has: of the one that was clicked, or of another one that anybody clicked. */
  private says(page: Look, part: Element, pick: Picked): "its" | "other" | undefined {
    if (this.words?.of !== pick || this.words.at !== this.picks[0]) {
      const forks = this.picks.flatMap((one) => (isSame(one, pick) ? [] : (fork(one, pick) ?? [])));
      const own = forks[0]?.other;
      const rivals = new Set(forks.flatMap(({ one, other }) => (other === own ? one : [])));
      const by = own ? owners(new Set([own, ...rivals, ...likes(own)])) : new Map();
      this.words = { of: pick, at: this.picks[0] ?? pick, by, own, rivals };
    }
    const { by, own, rivals } = this.words;
    if (!own) return;
    const [all, isOf] = [everything(page, part), titled(page, part)];
    const count = (items: Set<Element>, says: (words: string) => boolean) => {
      const held = new Map<Element, number>();
      for (const [words, item] of by)
        if (item && items.has(item) && says(words)) held.set(item, (held.get(item) ?? 0) + 1);
      return Math.max(0, ...held.values());
    };
    const [its, theirs] = [count(new Set([own]), (words) => holdsWords(all, words)), count(rivals, isOf)];
    return theirs > its ? "other" : its ? "its" : undefined;
  }
  /**
   * The page had it before anybody clicked there, and says that it is of another one of the list, as of the first at the
   * start: by which words.
   */
  private isFirsts(page: Look, part: Element, { item, list }: Picked): string | undefined {
    if (!item || !list || list.contains(part)) return;
    const by = owners([item, ...likes(item)]);
    const [all, isOf] = [everything(page, part), titled(page, part)];
    const says = (one: Element, words: string) =>
      one === item ? holdsWords(all, words) : isOf(words) && !this.still.has(words);
    const named = new Map([...by].flatMap(([words, one]) => (one && says(one, words) ? [[one, words]] : [])));
    const [[one, words] = []] = named;
    return named.size === 1 && one !== item ? words : undefined;
  }

  /** It is one of that list as what was clicked is, and nothing that a click there brings: this chooses another one. */
  private isAnother({ el: last, name, list, item }: Picked, page: Look, el: HTMLElement) {
    const its = keyOf(page, el);
    if (el.matches(FIELDS) || its === name) return false;
    const [kind, label] = controlOf(name);
    if (label.includes(" ") && familyOf(kind, label) === familyOf(...controlOf(its))) return true;
    return !!list && item === last && el.parentElement === list && alike(el, last);
  }
  /** The page is another one by now: nothing of that list is on it, for longer than one takes to be drawn anew. */
  private isGone(pick: Picked, page: Look, el: HTMLElement) {
    const { list, listed, at } = pick;
    if (!list || list.isConnected || performance.now() - at < BRINGS_MS || !isNew(pick, el)) return false;
    return this.once(page, ["gone", pick], () => !page.all().some((one) => listed.has(keyOf(page, one))));
  }

  /**
   * Whether a control is of what this agent clicked last. One that has nothing to do with that is too. `among`: the
   * words it was told by.
   */
  of(by: object, page: Look, el: HTMLElement, { among, used, wrote }: { among?: string } & Hands): Verdict {
    const own = this.last(by);
    if (!own || isSearch(page, el)) return "its";
    if (this.isAnother(own, page, el) || this.isGone(own, page, el)) return "its";
    const [now, put] = [performance.now(), wrote(el)];
    this.looks(page, own, el, wrote);
    // It is about to write over its own words: that click was to do something with those, and nothing came of it yet.
    if (put?.by === by && put.at < own.at && !isNew(own, el) && this.isAwaited(own)) return "later";
    const once = <T>(about: unknown[], work: () => T) => this.once(page, about, work);
    const led = this.led(page, el);
    const ways = led.flatMap((from) => {
      const last = once(["at", by, from], () => this.at(by, from));
      return last ? { from, last } : [];
    });
    const [way] = ways.sort((a, b) => b.last.at - a.last.at);
    if (!way) {
      if (isNew(own, el) || led.length) return "its";
      const part = apart(el, own.path);
      const others = once(["firsts", own, part], () => this.isFirsts(page, part, own));
      if (others && now - own.at < UNSAID_MS) return "later";
      if (others) this.still.add(others);
      return "its";
    }
    const { from, last } = way;
    const says = (at: Element) =>
      !!among && once([among, at], () => loose(at.textContent ?? "").includes(loose(among)));
    const waited = now - last.at;
    // What it brought was there, and a colleague put another one's in its place: nothing more is to come of it.
    const isTaken = once(["taken", by], () => this.taken(by)) === last;
    const late = waited < BRINGS_MS && !isTaken ? "later" : "other";
    const at = isSame(from, last) ? undefined : fork(from, last);
    if (at?.list.contains(el) && el !== at.list) {
      const item = apart(el, [at.list]);
      // It is in its own, drawn anew or not.
      if (item === at.other || says(item)) return "its";
      if (item === at.one || this.isBeside(last, el)) {
        // Each brings its own, by the same names.
        const others = from.name === last.name ? alike(at.one, at.other) : from.by !== by || used(el, last.at);
        return others ? late : "its";
      }
    }
    if (last.item?.contains(el)) return "its";
    const part = apart(el, last.path);
    if (says(part)) return "its";
    const came = isNew(last, el);
    const whose = once(["says", last, part], () => this.says(page, part, last));
    // Without a word of whose it is, only a form is taken for one of the list: another button of the page may be new too.
    const isForm = whose || el.matches(FIELDS) || once(["form", part], () => fieldsIn(part).some(page.usable));
    if (whose === "its" || (!whose && !(isForm && fills(from, el)))) return "its";
    // The page says that its own is the one that is on: what a colleague clicked there since only opened a menu.
    const on = isTaken ? once(["on", last], () => this.isStillOn(page, last)) : undefined;
    if (on) return on;
    if (isTaken) return "other";
    // Nothing was called so before the click: it is no form of the one before that the page drew once more.
    if (whose) return came && (late === "other" || !last.names.has(keyOf(page, el))) ? "its" : late;
    // The one clicked before it is there until then, though this one was too before that.
    const before = once(["before", last], () => this.picks.find((pick) => pick !== last && goWith(pick, last)));
    if (!came) this.looks(page, last, el, wrote);
    if (came || !before || isSame(before, last) || this.isAnswered(last, part)) return "its";
    return waited < (this.shows(last) ? BRINGS_MS : UNSAID_MS) ? "later" : "its";
  }

  /** What was clicked is on, and nothing that others clicked on its list since then. `later`: one may still come on. */
  private isStillOn(page: Look, pick: Picked): Verdict | undefined {
    const now = ({ el, name }: Picked) => {
      const [one, ...more] = el.isConnected ? [el] : page.namesakes(...controlOf(name));
      return more.length ? undefined : one;
    };
    const since = this.picks.filter((one) => one.at > pick.at && goWith(one, pick) && !isSame(one, pick));
    const [own, others] = [now(pick), since.map(now)];
    if (!own || !isTurned(own) || others.some((one) => one && isTurned(one))) return;
    return since.some((one) => this.isAwaited(one)) ? "later" : "its";
  }

  /** It came with this agent's last click. */
  brought(by: object, page: Look, el: HTMLElement) {
    const last = this.last(by);
    return !!last && isNew(last, el) && this.led(page, el)[0] === last;
  }
  /** It is in another row than the one clicked. `gone`: that one isn't on the list any more, drawn anew or not. */
  private inAnother({ had, item, list, items = 0, path }: Picked, el: HTMLElement): "gone" | "other" | undefined {
    if (!item || !list || item.contains(el)) return;
    const to = pathOf(el);
    const now = list.isConnected ? list : shapeOf(to) === shapeOf(path) ? to[path.indexOf(list)] : undefined;
    if (!now?.contains(el) || !isRow(apart(el, [now]), item)) return;
    if (!item.isConnected && howMany(now, item) < items) return "gone";
    return had.has(el) ? "other" : undefined;
  }
  /**
   * The button it just clicked (`el`), told by its name alone (`on`) where it was told by its row before, while nothing
   * came of that click: what it is to bring has one of its name, as the question whether to delete has. Where the page
   * deletes and asks nothing, the only one of that name is soon another row's.
   */
  repeats(by: object, page: Look, el: HTMLElement, on: string, those: HTMLElement[]): Verdict | "gone" {
    const last = this.last(by);
    const [one, ...more] = those;
    if (last?.el !== el || !one) return "its";
    const deletes = !more.length && isDelete(on) && holdsWords(controlOf(last.name)[1], on);
    const another = deletes ? this.inAnother(last, one) : undefined;
    if (another === "gone") return another;
    const isSilent = !this.isAnswered(last) && those.every((el) => last.had.has(el) && keyOf(page, el) === last.name);
    if (!another && !isSilent) return "its";
    return performance.now() - last.at < BRINGS_MS ? "later" : "other";
  }
}
