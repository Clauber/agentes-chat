import { CONTROLS, clean, type Look, NAMES } from "./dom";

/**
 * “Delete” stands in the row of Invoice 3, which is all that says what it deletes. Many a page keeps its rows and
 * writes others in them once one comes or goes: the same button stands in the row of Invoice 4 then.
 */
export type Row = {
  box: HTMLElement;
  /** All its text, which tells at once that nothing changed. */
  text: string;
  /** What it says and no other row of its list does. */
  tells: string[];
};

export const ROWS = 'tr,li,article,[role="row"],[role="listitem"]';
const LETTER = /\p{L}/u;
/** What one look learned of the rows, so a list of hundreds is read once. */
type Known = {
  boxes: Map<HTMLElement, HTMLElement | undefined>;
  said: Map<HTMLElement, string[]>;
  /** Without what its buttons are called, and as one text: one part may hold hundreds of controls. */
  words: Map<HTMLElement, string[]>;
  texts: Map<HTMLElement, string>;
  often: Map<HTMLElement[], Map<string, number>>;
};
const looks = new WeakMap<Look, Known>();
function knownIn(page: Look): Known {
  const known = looks.get(page) ?? {
    boxes: new Map(),
    said: new Map(),
    words: new Map(),
    texts: new Map(),
    often: new Map(),
  };
  looks.set(page, known);
  return known;
}

/** Its words, piece by piece as the page wrote them. `but`: without those in such parts. */
export function pieces(box: HTMLElement, but = "script,style,select,textarea"): string[] {
  const said = new Map<Element, string>();
  const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const { data, parentElement: up } = texts.currentNode as Text;
    if (up && data.trim() && !up.closest(but)) said.set(up, `${said.get(up) ?? ""} ${data}`);
  }
  return [...new Set([...said.values()].map(clean))];
}
/** What is written in the fields of a row: one that is edited in place has its words there. */
const fields = (box: HTMLElement) =>
  Array.from(box.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input,select,textarea"))
    .map((el) => clean(el instanceof HTMLSelectElement ? el.selectedOptions[0]?.label : el.value))
    .filter(Boolean);
const GIVEN = ["aria-label", "title", "alt"];
/** All that a part says: its words, what is written in its fields, and what it calls itself and what is in it. */
export const saidIn = (page: Look, box: HTMLElement) => [
  ...[page.plainText(box, 100_000), fields(box).join(" ")],
  ...[box, ...box.querySelectorAll(GIVEN.map((name) => `[${name}]`).join())].flatMap((el) =>
    GIVEN.flatMap((name) => el.getAttribute(name) ?? []),
  ),
];
const says = (box: HTMLElement, el: HTMLElement) => {
  const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) if ((texts.currentNode as Text).data.trim() && !el.contains(texts.currentNode)) return true;
  return false;
};
/** One of several drawn alike, side by side. */
function isListed(box: HTMLElement) {
  for (const one of box.parentElement?.children ?? [])
    if (one !== box && one.localName === box.localName && one.classList[0] === box.classList[0]) return true;
  return false;
}

/** The row a control stands in: of several of its name each one's own part of the list. */
export function rowIn(page: Look, el: HTMLElement): HTMLElement | undefined {
  const { boxes } = knownIn(page);
  if (!boxes.has(el)) boxes.set(el, findBox(page, el));
  return boxes.get(el);
}
function findBox(page: Look, el: HTMLElement) {
  const same = page.namesakes(page.kind(el), page.label(el));
  const at = same.indexOf(el);
  // They are in the order they stand: a part that holds another one holds the next one too.
  const next = at < 0 ? [] : [same[at - 1], same[at + 1]].flatMap((one) => one ?? []);
  if (next.length) {
    let box = el;
    for (let up = el.parentElement; up && !next.some((one) => up?.contains(one)); up = up.parentElement) box = up;
    if (box !== el && (box.matches(ROWS) || isListed(box)) && says(box, el)) return box;
  }
  for (let up = el.parentElement?.closest<HTMLElement>(ROWS); up; up = up.parentElement?.closest<HTMLElement>(ROWS))
    if (says(up, el)) return up;
}

/** The row as it is now, to know it by later. */
export function rowOf(page: Look, el: HTMLElement): Row | undefined {
  const box = rowIn(page, el);
  if (!box) return;
  const { said, words: plain, texts, often } = knownIn(page);
  const once = <T>(all: Map<HTMLElement, T>, one: HTMLElement, make: () => T): T => {
    const had = all.get(one) ?? make();
    all.set(one, had);
    return had;
  };
  const says = (one: HTMLElement) => once(said, one, () => pieces(one));
  const same = page.namesakes(page.kind(el), page.label(el));
  let own: string[];
  if (same.length > 1) {
    let count = often.get(same);
    if (!count) {
      count = new Map();
      for (const one of new Set(same.map((each) => rowIn(page, each))))
        for (const piece of one ? says(one) : []) count.set(piece, (count.get(piece) ?? 0) + 1);
      often.set(same, count);
    }
    own = says(box).filter((piece) => count.get(piece) === 1);
  } else {
    // With no other to tell it from, what its buttons are called says nothing of it.
    const words = once(plain, box, () => pieces(box, `script,style,select,textarea,${NAMES}`));
    own = words.length ? words : says(box).filter((piece) => piece !== page.label(el));
  }
  // A number alone is how many or how much, for as long as there is a name.
  const names = own.filter((piece) => LETTER.test(piece));
  return { box, text: once(texts, box, () => box.textContent), tells: names.length ? names : own };
}

/** How much of what told the row is still in the one its control stands in now. */
function left(page: Look, el: HTMLElement, { box: old, text, tells }: Row): "all" | "some" | "none" {
  const box = old.isConnected && old.contains(el) ? old : rowIn(page, el);
  if (!box || box.textContent === text) return "all";
  const now = new Set([...pieces(box), ...fields(box)]);
  const kept = tells.filter((piece) => now.has(piece)).length;
  return kept === tells.length ? "all" : kept ? "some" : "none";
}
/**
 * Whether a control stands in another row than it did. One that kept some of its words is the same for as long as those
 * around it keep some of theirs (`others`): the next page of a list may have one that begins as this one did.
 */
export function isOther(page: Look, el: HTMLElement, was: Row, others: () => Iterable<readonly [HTMLElement, Row]>) {
  const still = left(page, el, was);
  if (still !== "some") return still === "none";
  let [stay, went] = [0, 0];
  for (const [one, row] of others()) {
    if (one === el || !one.isConnected) continue;
    if (left(page, one, row) === "none") went++;
    else stay++;
  }
  return went > stay;
}

/** The most that is told of a row. */
const SAID = 200;
const flat = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, SAID);
/** The words of its row, without the buttons that every row has. None: it stands in none. */
export function wordsBy(page: Look, el: HTMLElement): string {
  const box = rowIn(page, el);
  if (!box) return "";
  const common = new Set([page.label(el)]);
  for (const one of box.querySelectorAll<HTMLElement>(CONTROLS))
    if (page.namesakes(page.kind(one), page.label(one)).length > 1) common.add(page.label(one));
  const lines = page.plainText(box, 2 * SAID).split("\n");
  return flat(lines.filter((line) => !common.has(clean(line))).join(" ")) || flat(page.plainText(box, SAID));
}
/** The words of a part of the page, without those on its buttons. */
export const wordsIn = (page: Look, part: Element) => flat(page.plainText(part, SAID + 1, `,${NAMES}`));
/** The heading of the part of the page a control is in. */
export function headingOver(page: Look, el: HTMLElement): string {
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement)
    for (const head of up.querySelectorAll<HTMLElement>('h1,h2,h3,h4,legend,[role="heading"]')) {
      const words = flat(page.plainText(head, SAID));
      if (words) return words;
    }
  return "";
}
/** What stands by a control that is alone of its name: the first words around it when they are few, else their heading. */
export function wordsAround(page: Look, el: HTMLElement): string {
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
    const words = page.plainText(up, SAID + 1, `,${NAMES}`);
    if (words) return words.length > SAID ? headingOver(page, el) : flat(words);
  }
  return "";
}
const ABOUT = "(?:less than|about|over|almost|menos de|cerca de|mais de|más de|quase|casi)";
const SPAN = String.raw`(?:${ABOUT}\s+)?(?:\d+|an?|one|uma?|una?)\s*(?:s|secs?|seconds?|segundos?|m|mins?|minutes?|minutos?|h|hrs?|hours?|horas?|d|days?|d[ií]as?)`;
/** “2 min ago”, “há 3 dias”: how long ago, in words. */
const AGO = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${SPAN}\s+(?:ago|atrás)|(?:há|hace)\s+${SPAN}|just now|agora(?: mesmo)?|ahora(?: mismo)?)(?!\p{L})`,
  "giu",
);
/** All a row says, for whom any change of it counts. A time that is told as how long ago is the same time. */
export function allOf(page: Look, box: HTMLElement) {
  const times = Array.from(box.querySelectorAll("time[datetime]"), (time) => time.getAttribute("datetime"));
  return [page.plainText(box, 1_000, ",time[datetime]").replace(AGO, "…"), ...times];
}
