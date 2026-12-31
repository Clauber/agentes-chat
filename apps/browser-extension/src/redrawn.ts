import { defaultSubmitter, formFor, type Look, type Place, samePage, standing } from "./dom";
import type { Row } from "./rows";

/**
 * A page often draws a control again: another element and, for whoever knew it, the same one. What an agent's handle
 * stands for, and how to find it once its element is gone.
 */
export type Entry = {
  element: HTMLElement;
  kind: string;
  label: string;
  fingerprint: string;
  submitter?: HTMLElement;
  /** What a person was asked about, and the words of its row that they were told. */
  review?: { all: string; beside: string };
  /** Which of those of its name it is, as the page had them when it was read. */
  place?: Place;
  /** The row it stood in as its agent was last told of it. */
  row?: Row;
  /** Of a tab, what the page calls the list it is in: two parts of a page may each have a tab called “Text”. */
  list?: string;
  /** The words it stood by each time the agent was told of it, the last first: they change with the page. */
  told?: string[];
  /** Of what opened something: a click on it only shows, and adds nothing. */
  shows?: boolean;
};

export function entryOf(page: Look, element: HTMLElement, place?: Place): Entry {
  const list = listNamed(page, element);
  return {
    element,
    kind: page.kind(element),
    label: page.label(element),
    fingerprint: fingerprint(page, element),
    submitter: defaultSubmitter(element),
    ...(place ? { place } : {}),
    ...(list ? { list } : {}),
  };
}
/** The same, for finding it again among those alike: this asks about every control of the page. */
export const placed = (page: Look, el: HTMLElement) => entryOf(page, el, page.place(el));

function listNamed(page: Look, el: HTMLElement): string | undefined {
  const list = el.matches('[role="tab"]') ? el.closest<HTMLElement>('[role="tablist"]') : null;
  return list?.matches("[aria-label],[aria-labelledby]") ? page.label(list) : undefined;
}

const ID = 2;
export function fingerprint(page: Look, el: HTMLElement) {
  const form = formFor(el);
  const submit = defaultSubmitter(el);
  return JSON.stringify([
    samePage(location.href),
    el.localName,
    el.id,
    el.getAttribute("name"),
    el.getAttribute("role"),
    el.getAttribute("type"),
    el.title,
    submit && [
      page.label(submit),
      samePage(submit.formAction),
      submit.formMethod,
      submit.disabled,
      submit.id,
      submit.value,
    ],
    page.label(el),
    el instanceof HTMLInputElement && ["button", "submit"].includes(el.type) ? el.value : null,
    el.closest<HTMLAnchorElement>("a[href]")?.href,
    el instanceof HTMLButtonElement || el instanceof HTMLInputElement ? samePage(el.formAction) : null,
    form?.action,
    form?.method,
    el instanceof HTMLSelectElement
      ? Array.from(el.options)
          .slice(0, 30)
          .map((o) => [o.label, o.value, o.disabled])
      : null,
  ]);
}
/** Alike in all that a handle stands for. The id says little: many pages make a new one each time they draw it. */
function sameAs(page: Look, el: HTMLElement, { fingerprint: print, list }: Entry) {
  if (listNamed(page, el) !== list) return false;
  const [now, was] = [fingerprint(page, el), print].map((p) => JSON.stringify(JSON.parse(p).toSpliced(ID, 1)));
  return now === was;
}

/** The same control after the page drew it again: the only one alike, or of several the one in its place. */
export function drawnAgain(page: Look, entry: Entry): HTMLElement | undefined {
  const { element, kind, label, place } = entry;
  // Many a page makes one tab of another, or keeps those of a panel that it doesn't show: what a tab is called is what it
  // is, and out of sight it is none.
  const isThere = kind !== "tab" || (page.visible(element) && page.label(element) === label);
  if (element.isConnected && isThere) return element;
  const same = page.namesakes(kind, label);
  const alike = same.filter((el) => sameAs(page, el, entry));
  if (!place) return alike.length === 1 ? alike[0] : undefined;
  // It was alone, and the page has others of its name now.
  if (place.of === 1) return alike.length > 1 ? inItsSpot(alike, element) : alike[0];
  if (same.length === place.of && place.at >= 0) return alike.find((el) => el === same[place.at]);
  // One came or went: only the words by it still tell.
  const [one, more] = place.by ? standing(page, alike, place.by, true) : [];
  return more || alike.length < 2 ? undefined : one;
}

/** How a control or a part is now, which says nothing of which one it is. */
const PASSING = /state|status|mode|theme|visible|active|select|open|expand|focus|hover|highlight|check|press/;
const SWITCHED = /^(|true|false|on|off|open|closed)$/i;
/**
 * What the page itself calls a control and the parts it is in: a track, a layer, a section. A name with a number may
 * be its place in a list, which moves: it tells one from another, and never that two are the same.
 */
function marksOf(el: HTMLElement) {
  const names = new Set<string>();
  const numbers = new Map<string, Set<string>>();
  for (let up: Element | null = el; up; up = up.parentElement)
    for (const { name, value } of up.attributes) {
      if ((name !== "id" && !name.startsWith("data-")) || PASSING.test(name) || SWITCHED.test(value)) continue;
      if (!/\d/.test(value)) names.add(`${name}=${value}`);
      else if (name !== "id") numbers.set(name, (numbers.get(name) ?? new Set()).add(value));
    }
  return { names, numbers };
}
type Marks = ReturnType<typeof marksOf>;
/** It carries all that the page called the old one and what held it, and no other number. */
const carries = (now: Marks, was: Marks) =>
  [...was.names].every((name) => now.names.has(name)) &&
  [...was.numbers].every(([name, said]) => {
    const is = now.numbers.get(name);
    return !is || [...said].every((number) => is.has(number));
  });
/** Of controls alike in their names: this one can be that old one, drawn again. */
export const mayBe = (el: HTMLElement, old: HTMLElement) => carries(marksOf(el), marksOf(old));
/** The only one that can be the old one. */
function inItsSpot(alike: HTMLElement[], old: HTMLElement): HTMLElement | undefined {
  const [one, more] = alike.filter((el) => mayBe(el, old));
  return more ? undefined : one;
}

/** Of several, the only one in the smallest part of the page that holds this one too. None when this is one of them. */
export function beside(several: HTMLElement[], el: HTMLElement): HTMLElement[] {
  if (several.includes(el)) return [];
  for (let part = el.parentElement; part; part = part.parentElement) {
    const near = several.filter((one) => part?.contains(one));
    if (near.length) return near.length === 1 ? near : [];
  }
  return [];
}
