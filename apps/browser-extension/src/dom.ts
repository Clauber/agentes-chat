import type { BrowserAction, BrowserCommand } from "@agenteschat/adapters/browser-device";

/** What the page script knows of a page: its controls, their names, and what in it is private. */

export const CONTROLS = [
  "a[href],button,input,select,textarea,summary",
  ..."button,link,checkbox,radio,switch,tab,option,menuitem,menuitemradio,menuitemcheckbox,treeitem,combobox,textbox,slider"
    .split(",")
    .map((role) => `[role="${role}"]`),
  '[contenteditable]:not([contenteditable="false"])',
].join(",");
/** What a page says is private. */
export const MARKED = "[data-private],[data-sensitive]";
export const SECRET = `input[type="password"],input[type="file"],[autocomplete*="password" i],[autocomplete*="one-time-code" i],[autocomplete^="cc-" i],[autocomplete*=" cc-" i],${MARKED}`;
const FIELD = "input,textarea,select";
const GROUPS = '[role="group"],[role="radiogroup"],fieldset';
const TYPED = "text,search,email,url,tel,number,date,time,month,week,datetime-local".split(",");
const INPUTS = new Set([...TYPED, "button", "submit", "checkbox", "radio", "range", "color"]);
/** Whose text the list of controls already gives. A link stays in the text: it is often part of a sentence. */
export const NAMES =
  "button,label,summary,[role=button],[role=tab],[role=menuitem],[role=option],[role=combobox],[contenteditable]";
const PRIVATE =
  /password|passcode|passwd|senha|captcha|one.?time|otp\b|\bpin\b|security.?code|verification.?code|codigo de (acesso|seguranca|verificacao)|card.?number|credit.?card|cartao|cvv|cvc|cc-number|cc-exp|cc-csc|authenticat|private.?key|api.?key|access.?token|recovery.?code|codigo de recuperacao|secret.?key|chave privada|seed.?phrase/i;

/**
 * The app's own pages say what they are, at any address: an agent there could answer its own request (ADR 0341 §5). It
 * is told what they show (`sight`), and only people act there.
 */
export const OWN_PAGE = 'meta[name="agentes-chat"]';
/** An address without the hash a page keeps its state in: `#data=…` is the same page, `#/orders/2` another one. */
export const samePage = (href: string) => href.replace(/#(?![/!]).*$/, "");
export const clean = (s: string | null | undefined) => s?.replace(/\s+/g, " ").trim().slice(0, 120) ?? "";
const isButton = (el: Element): el is HTMLInputElement =>
  el instanceof HTMLInputElement && (el.type === "button" || el.type === "submit");
export const typed = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TYPED.includes(el.type));
const slides = (el: Element) => el.matches('input[type="range"],input[type="color"],[role="slider"]');
/** On or off: a checkbox, a switch, a button that stays pressed. */
const switches = (el: Element) =>
  el.matches('input[type="checkbox"],input[type="radio"]') ||
  ["aria-checked", "aria-pressed"].some((a) => el.hasAttribute(a));
/** The label the page puts to it, as beside a switch, which has no words of its own. */
const labelOf = (el: Element) =>
  el instanceof HTMLButtonElement || el.matches(FIELD) ? (el as HTMLInputElement).labels?.[0] : undefined;
/** What it is, for one that the page gives no name. */
const what = (el: Element) =>
  el.getAttribute("role") || (el instanceof HTMLInputElement && switches(el) ? el.type : el.localName);
/** A choice drawn by the page itself: its options show up in a list once it is clicked. */
const lists = (el: Element) =>
  !typed(el) && (el.getAttribute("role") === "combobox" || el.getAttribute("aria-haspopup") === "listbox");
/** A rich text field: the outermost element the page lets a person write in. */
export const editor = (el: HTMLElement) => el.isContentEditable && !el.parentElement?.isContentEditable;

/** The innermost element that has the focus. */
export function focused(): HTMLElement | undefined {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el instanceof HTMLElement && el !== document.body ? el : undefined;
}
/**
 * The focus goes where a press on this takes it: to that, to what holds it, or else just away from where it was. While
 * the person is in the side panel or in another window the browser moves it and the page hears nothing, and many a
 * field takes what was written only once it is left: it is told then.
 */
export function focusOn(el: HTMLElement) {
  const was = focused();
  let at: Element | null = el;
  while (at) {
    if (at instanceof HTMLElement) at.focus({ preventScroll: true });
    if (at === focused()) break;
    const root = at.getRootNode();
    at = at.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
  if (!at) was?.blur();
  const now = focused();
  if (was === now || document.hasFocus()) return;
  const tell = (one: HTMLElement | undefined, types: string[], relatedTarget: HTMLElement | null = null) => {
    for (const type of types)
      one?.dispatchEvent(
        new FocusEvent(type, { relatedTarget, bubbles: type.startsWith("focus") && type !== "focus", composed: true }),
      );
  };
  tell(was, ["blur", "focusout"], now);
  tell(now, ["focus", "focusin"], was);
}

/** How a control takes a value. None: it doesn't. */
export type Takes = "text" | "option" | "list" | "slide" | "switch";
export const takes = (el: HTMLElement): Takes | undefined =>
  typed(el) || editor(el)
    ? "text"
    : el instanceof HTMLSelectElement
      ? "option"
      : slides(el)
        ? "slide"
        : lists(el)
          ? "list"
          : switches(el)
            ? "switch"
            : undefined;

/** Whether an action can be done to a control of this kind. */
export function fits(action: BrowserAction, el: HTMLElement): boolean {
  const how = takes(el);
  if (action === "fill" || action === "add") return how === "text";
  if (action === "select") return how === "option" || how === "list";
  return action !== "set" || !!how;
}

/** The document and every open shadow root in it, an outer one before those inside it. */
export function roots(): (Document | ShadowRoot)[] {
  const found: (Document | ShadowRoot)[] = [document];
  for (const root of found) {
    for (const el of root.querySelectorAll("*")) {
      const inner = el.shadowRoot;
      if (inner && !el.closest(`${SECRET},${HIDES}`)) found.push(inner);
    }
  }
  return found;
}

/** aria-hidden and inert don't keep a field out of a screenshot. */
export function rendered(el: HTMLElement) {
  if (el.checkVisibility) {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  } else {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0) return false;
  }
  return el.getClientRects().length > 0;
}
/** What can be done to a thing of a list is often drawn only while the pointer is over it. A press there finds it. */
function underPointer(el: HTMLElement) {
  const one = el.closest<HTMLElement>("button,[role=button],a[href]");
  if (!one?.checkVisibility?.({ checkVisibilityCSS: true })) return false;
  const { left, top, width, height } = one.getBoundingClientRect();
  if (!width) return false;
  const [x, y] = [left + width / 2, top + height / 2];
  const root = one.getRootNode() as Document | ShadowRoot;
  if (one.contains(root.elementFromPoint(x, y))) return true;
  // One further down in its list than is seen of that has nothing over it to tell.
  return scrolledAway(one, x, y) && getComputedStyle(one).pointerEvents !== "none";
}
/** Out of what is seen of the page, or of a part of it that scrolls by itself. */
function scrolledAway(el: HTMLElement, x: number, y: number) {
  const outside = (left: number, top: number, right: number, bottom: number) =>
    x < left || y < top || x > right || y > bottom;
  for (let up = el.parentElement; up; up = up.parentElement) {
    if (up.scrollHeight <= up.clientHeight && up.scrollWidth <= up.clientWidth) continue;
    const { left, top, right, bottom } = up.getBoundingClientRect();
    if (/auto|scroll/.test(getComputedStyle(up).overflow) && outside(left, top, right, bottom)) return true;
  }
  return outside(0, 0, innerWidth, innerHeight);
}
const LAID_OVER = 'input[type="checkbox"],input[type="radio"],input[type="range"],input[type="color"],select';
/** Most kits draw a checkbox themselves and lay the browser's own over it, unseen: that one takes the click. */
function isLaidOver(el: HTMLElement) {
  if (!el.matches(LAID_OVER) || !el.checkVisibility?.({ checkVisibilityCSS: true })) return false;
  const own = el.getBoundingClientRect();
  const isUnder = (drawn: HTMLElement) => {
    const { left, top, right, bottom } = drawn.getBoundingClientRect();
    return own.left <= right && own.right >= left && own.top <= bottom && own.bottom >= top;
  };
  const labels = el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el.labels : null;
  return [el.parentElement, ...(labels ?? [])].some((drawn) => !!drawn && rendered(drawn) && isUnder(drawn));
}
/** There for a person to use: seen, or seen by going there with the pointer. */
export const present = (el: HTMLElement) => rendered(el) || underPointer(el) || isLaidOver(el);

export const formFor = (el: HTMLElement) =>
  "form" in el && el.form instanceof HTMLFormElement ? el.form : el.closest("form");
export const dialogFor = (el: HTMLElement) => el.closest('dialog,[role="dialog"],[role="alertdialog"]');

export function defaultSubmitter(el: HTMLElement) {
  if (!(el instanceof HTMLInputElement) || !el.form || ["button", "checkbox", "radio", "submit"].includes(el.type))
    return;
  return Array.from(el.form.elements).find(
    (field): field is HTMLInputElement | HTMLButtonElement =>
      (field instanceof HTMLButtonElement || field instanceof HTMLInputElement) && field.type === "submit",
  );
}

/**
 * Which one it is of the controls of its name: the words it stands by, and its place among how many. A list's own
 * button, one of many, has none (`at` -1).
 */
export type Place = { by?: string; at: number; of: number };
/** Controls read for one list. A row of a grid is many of them and one line. */
export const LISTED = 1_500;
/** With more of one name than this it is a list's own button, and its place says little. */
const NAMESAKES = 6;
/** With more buttons than this a group is a gallery, whose items bring what they show, and not one setting. */
const CHOICES = 12;

/** What a page says of a part that isn't to be used. */
export const HIDES = '[hidden],[inert],[aria-hidden="true"]';

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;
const meet = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
});
/** Tells what shows now without scrolling: in the window, and in every part of the page that cuts what it holds. */
export function inSight() {
  const frames = new Map<Element, Box>();
  /** What of the window an element leaves to those in it. */
  function frame(el: Element | null): Box {
    if (!el) return { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const known = frames.get(el);
    if (known) return known;
    const { overflow, position } = getComputedStyle(el);
    // A fixed one stands on the window, whatever part it is written in.
    const around = frame(position === "fixed" ? null : el.parentElement);
    const own = /hidden|clip|auto|scroll/.test(overflow) ? meet(around, el.getBoundingClientRect()) : around;
    frames.set(el, own);
    return own;
  }
  // What is written for a screen reader alone is a pixel wide.
  return (el: Element) => {
    const { left, top, right, bottom } = meet(frame(el.parentElement), el.getBoundingClientRect());
    return right - left > 1 && bottom - top > 1;
  };
}

/**
 * One look at the page. What it learns of an element (seen, named, private) holds for this look only, so a page of
 * thousands of nodes asks the browser for each once. `closed`: what nobody sees counts too, as what a menu holds.
 * `under`: parts that count as they are though a menu lies over them.
 */
export function look(closed = false, under: Element[] = []) {
  const seen = new Map<Element, boolean>();
  const flows = new Map<Element, Element>();
  const names = new Map<Element, string>();
  const forms = new Map<HTMLFormElement, boolean>();
  const called = new Map<Element, string>();
  let found: HTMLElement[] | undefined;
  let every: HTMLElement[] | undefined;
  let alike: Map<string, HTMLElement[]> | undefined;
  const places = new Map<HTMLElement[], (string | undefined)[]>();

  function visible(el: HTMLElement): boolean {
    const known = seen.get(el);
    if (known !== undefined) return known;
    const hidden = el.closest(HIDES);
    const is = el.isConnected && (closed || ((!hidden || under.includes(hidden)) && present(el)));
    seen.set(el, is);
    return is;
  }

  /** The part whose lines the words in an element run in: a sentence with a link or a bold word in it is one line. */
  function flow(el: Element): Element {
    const known = flows.get(el);
    if (known) return known;
    const up = getComputedStyle(el).display === "inline" ? el.parentElement : null;
    const part = up ? flow(up) : el;
    flows.set(el, part);
    return part;
  }

  // An implicit label may wrap a textarea or a private element. Use the same filter as the page text. `may`: only the
  // words in these.
  function plainText(root: Element | ShadowRoot, limit: number, also = "", may?: (el: Element) => boolean) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let body = "";
    let last: Element | undefined;
    for (let node = walker.nextNode(), n = 0; node && n < 12000 && body.length < limit; node = walker.nextNode(), n++) {
      const text = node.textContent?.replace(/\s+/g, " ").trim();
      const parent = text ? node.parentElement : null;
      if (
        !text ||
        !parent ||
        parent.closest(`script,style,noscript,template,textarea,input,select,option,svg,${SECRET}${also}`)
      )
        continue;
      if (!visible(parent) || (may && !may(parent))) continue;
      const part = flow(parent);
      let before = node.previousSibling;
      while (before instanceof Comment) before = before.previousSibling;
      const goesOn = part === last && before?.nodeName !== "BR";
      last = part;
      // A page writes “5 pause” and “s” as two texts, and one word.
      const glued = before instanceof Text && !/\s$/.test(before.data) && !/^\s/.test(node.textContent ?? "");
      const joint = !body ? "" : !goesOn ? "\n" : glued || /^[,.;:!?)]/.test(text) ? "" : " ";
      body += joint + text.slice(0, limit - body.length);
    }
    return body.trim();
  }

  /** The name the page gives an element, apart from the words in it. */
  function given(el: HTMLElement) {
    // One the page took away since stands in no document.
    const root = el.isConnected ? (el.getRootNode() as Document | ShadowRoot) : document;
    const by = el
      .getAttribute("aria-labelledby")
      ?.split(/\s+/)
      .slice(0, 4)
      .map((id) => {
        const text = root.getElementById(id);
        return text ? plainText(text, 120) : "";
      })
      .join(" ")
      .trim();
    return by || el.getAttribute("aria-label");
  }

  function label(el: HTMLElement): string {
    const known = names.get(el);
    if (known !== undefined) return known;
    const labelled = labelOf(el);
    const writes = el.matches(FIELD) || el.isContentEditable;
    const name = clean(
      given(el) ||
        (isButton(el) && el.value) ||
        (writes ? "" : plainText(el, 120)) ||
        (labelled && plainText(labelled, 120)) ||
        el.getAttribute("placeholder") ||
        el.getAttribute("aria-placeholder") ||
        el.getAttribute("data-placeholder") ||
        el.title ||
        el.querySelector("img[alt]")?.getAttribute("alt") ||
        el.getAttribute("name") ||
        what(el),
    );
    names.set(el, name);
    return name;
  }

  function sensitive(el: HTMLElement) {
    if (el.closest(SECRET) || el.querySelector(SECRET)) return true;
    const about = ["id", "name", "autocomplete", "placeholder", "aria-label"].map((a) => el.getAttribute(a));
    return PRIVATE.test(
      [...about, label(el)]
        .join(" ")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, ""),
    );
  }

  // Include fields associated by the form attribute even when they sit outside the form's subtree.
  function privateForm(form: HTMLFormElement) {
    const known = forms.get(form);
    if (known !== undefined) return known;
    const blocked =
      !!form.querySelector(SECRET) ||
      Array.from(form.elements).some(
        (field) =>
          field instanceof HTMLElement &&
          (field.matches(SECRET) || (field.matches('input:not([type="hidden"]),textarea,select') && sensitive(field))),
      );
    forms.set(form, blocked);
    return blocked;
  }

  const isOff = (el: HTMLElement) => el.matches(':disabled,[aria-disabled="true"]');
  const usable = (el: HTMLElement) => !isOff(el) && offered(el);
  function offered(el: HTMLElement) {
    if (el.matches('input[type="hidden"]') || !visible(el) || sensitive(el)) return false;
    if (el.isContentEditable && !el.matches("a[href],button") && !editor(el)) return false;
    const form = formFor(el);
    if (form && privateForm(form)) return false;
    if (el instanceof HTMLAnchorElement && (!/^https?:$/.test(el.protocol) || el.username || el.password)) return false;
    return !(el instanceof HTMLInputElement && !INPUTS.has(el.type));
  }

  /** Every control, or those `may` lets through: asking whether one is usable is the slow part of a long page. */
  function* controls(may: (el: HTMLElement) => boolean = () => true) {
    for (const el of drawn()) if (may(el) && usable(el)) yield el;
  }
  function drawn(): HTMLElement[] {
    found ??= roots().flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>(CONTROLS)));
    return found;
  }
  /** Those that stand there and can't be used for now, as what splits a clip while the playhead is elsewhere. */
  const off = (): HTMLElement[] => drawn().filter((el) => isOff(el) && offered(el));
  /** All the words it may be called by, apart from those of an element that labels it. */
  function calls(el: HTMLElement): string {
    const known = called.get(el);
    if (known !== undefined) return known;
    const words = [
      // One with no words of its own is called by what it is.
      ...[...SAYS, "aria-placeholder", "data-placeholder"].map((a) => el.getAttribute(a)),
      ...[el.getAttribute("role"), what(el), el.localName],
      ...[labelOf(el)?.textContent, el.matches(FIELD) ? null : el.textContent],
      isButton(el) ? el.value : null,
      el.firstElementChild ? el.querySelector("img[alt]")?.getAttribute("alt") : null,
    ];
    const all = words.map((said) => (said ? loose(said) : "")).join("\n");
    called.set(el, all);
    return all;
  }

  /** All of them, or as many as are ever read, in the order they stand. */
  function all(): HTMLElement[] {
    if (every) return every;
    every = [];
    for (const el of controls()) if (every.push(el) > LISTED) break;
    return every;
  }
  /** Those of one kind and name, in the order they stand. */
  function namesakes(ofKind: string, name: string): HTMLElement[] {
    if (!alike) {
      alike = new Map();
      for (const el of all()) {
        const key = `${kind(el)} ${label(el)}`;
        const same = alike.get(key);
        if (same) same.push(el);
        else alike.set(key, [el]);
      }
    }
    return alike.get(`${ofKind} ${name}`) ?? [];
  }

  /** `controls` false: without the words that already stand as a control's name in the list above the text. */
  function pageText(limit: number, controls = true) {
    let text = "";
    for (const root of roots()) {
      if (text.length >= limit) break;
      const from = root instanceof Document ? (root.body ?? root.documentElement) : root;
      const own = plainText(from, limit - text.length, controls ? "" : `,${NAMES}`);
      if (own) text += `${text ? "\n" : ""}${own}`;
    }
    return text;
  }

  /** What a button shows that its name doesn't say, as one called “Edit caption 3” with the words of that caption on it. */
  function shows(el: HTMLElement): string {
    if (!el.matches(NAMES) || el.isContentEditable || !given(el)) return "";
    // One letter alone, as the M on “Mute Bass”, says nothing.
    const words = (text: string | null): string[] => plain(text).match(/[\p{L}\p{N}]{2,}|\p{N}/gu) ?? [];
    const own = words(label(el));
    return words(el.textContent).every((word) => own.includes(word)) ? "" : clean(plainText(el, 90)).slice(0, 80);
  }

  /** What an ordinary field holds now. A private one is never `usable`, so it never gets here. */
  function holds(el: HTMLElement): string {
    if (el instanceof HTMLSelectElement) {
      const options = Array.from(el.options).slice(0, 30);
      return ` = ${JSON.stringify(clean(el.selectedOptions[0]?.label))} [${options.map((o) => clean(o.label)).join(" | ")}]`;
    }
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio"))
      return el.checked ? " checked" : "";
    if (el instanceof HTMLInputElement && ["range", "color"].includes(el.type)) return ` = ${el.value}`;
    const at = el.getAttribute("role") === "slider" && (el.getAttribute("aria-valuetext") ?? el.ariaValueNow);
    if (at) return ` = ${clean(at)}`;
    if (typed(el)) return el.value ? ` = ${JSON.stringify(clean(el.value))}` : "";
    if (editor(el)) return el.innerText.trim() ? ` = ${JSON.stringify(clean(el.innerText))}` : "";
    const on = ["aria-checked", "aria-selected", "aria-pressed", "aria-expanded"].find(
      (a) => el.getAttribute(a) === "true",
    );
    // Of a menu's button nothing is said: what is in it isn't a part of the page.
    const folded = el.getAttribute("aria-expanded") === "false" && !el.hasAttribute("aria-haspopup");
    return on ? ` ${on.slice(5)}` : folded ? " collapsed" : "";
  }

  /** The group of controls it is in, when the page names it: “Sound”, over a button for each drum kit. */
  function group(el: HTMLElement) {
    const box = el.closest<HTMLElement>(GROUPS);
    const legend = box?.querySelector<HTMLElement>(":scope > legend");
    const name = box ? clean(given(box) || (legend && plainText(legend, 120))) : "";
    return box && name ? { name, box } : undefined;
  }
  /** Of the one button that is on in such a group: what the page calls them, and the names of all. */
  function choice(el: HTMLElement): { name: string; all: string[] } | undefined {
    const { name, box } = (switches(el) && group(el)) || {};
    if (!name || !box) return;
    const those = Array.from(box.querySelectorAll<HTMLElement>(CONTROLS)).filter((one) => switches(one) && usable(one));
    const [on, more] = those.filter(holds);
    if (on !== el || more || those.length < 2 || those.length > CHOICES) return;
    const all = those.map(label);
    // The steps of a drum machine are told by a number alone, and any of them may come on beside this one.
    const words = all.map((one) => one.replace(/\d+/g, "#"));
    const counts = words.some((one, i) => /\p{L}/u.test(one) && words.indexOf(one) !== i);
    return counts || new Set(all).size < all.length ? undefined : { name, all };
  }

  const kind = (el: HTMLElement) =>
    clean(
      el.getAttribute("role") ||
        (el instanceof HTMLInputElement
          ? el.type
          : el instanceof HTMLAnchorElement
            ? "link"
            : editor(el)
              ? "editor"
              : el.localName),
    );

  /** The widest part of the page it alone is in, of the `others` of its name. */
  function part(el: HTMLElement, others: HTMLElement[]) {
    let box = el;
    for (let up = el.parentElement; up && !others.some((o) => o !== el && up?.contains(o)); up = up.parentElement)
      box = up;
    return box;
  }
  /** Where it stands, for telling it from the `others` of its name: what is in its own part, and what is before it. */
  function around(el: HTMLElement, others: HTMLElement[]) {
    const box = part(el, others);
    const before = box.previousElementSibling;
    return {
      inside: clean(plainText(box, 120)).slice(0, 80),
      after: before instanceof HTMLElement ? clean(plainText(before, 120)).slice(-80) : "",
    };
  }

  function place(el: HTMLElement): Place {
    const same = namesakes(kind(el), label(el));
    if (same.length < 2) return { at: 0, of: 1 };
    if (same.length > NAMESAKES) return { at: -1, of: same.length };
    let words = places.get(same);
    if (!words) {
      const stand = same.map((one) => around(one, same));
      const said = [stand.map((s) => s.inside.slice(0, 30).trim()), stand.map((s) => s.after.slice(-30).trim())];
      words = said.find((by) => new Set(by).size === same.length && by.every(Boolean)) ?? [];
      places.set(same, words);
    }
    const at = same.indexOf(el);
    return { by: words[at], at, of: same.length };
  }

  return {
    ...{ visible, plainText, label, calls, sensitive, usable, controls, off, all, namesakes },
    ...{ pageText, shows, holds, group, choice, kind, part, around, place },
  };
}
export type Look = ReturnType<typeof look>;

export function trigger(command: BrowserCommand, el: HTMLElement) {
  return command.action === "press" && command.key === "Enter" ? (defaultSubmitter(el) ?? el) : el;
}

/** A click, or a key that does what one does. */
export const clicks = (command: BrowserCommand) =>
  command.action === "click" ||
  command.action === "double_click" ||
  (command.action === "press" && (command.key === "Enter" || command.key === "Space"));

/** Where using this control leads, by the link or the form it is in. */
export function linkFor(command: BrowserCommand, el: HTMLElement) {
  if (!clicks(command)) return;
  const anchor = el.closest<HTMLAnchorElement>("a[href]");
  if (anchor) return anchor.href;
  const form = formFor(el);
  if (form && (el instanceof HTMLButtonElement || el instanceof HTMLInputElement)) {
    if (el.type === "submit") return el.hasAttribute("formaction") ? el.formAction : form.action;
    if (command.action === "press" && command.key === "Enter" && el instanceof HTMLInputElement) {
      const submit = defaultSubmitter(el);
      return submit?.hasAttribute("formaction") ? submit.formAction : form.action;
    }
  }
}

/** How the browser's own fields want what they hold to be written. */
const FORMS: Partial<Record<string, string>> = {
  ...{ date: "2026-12-31", time: "18:30", "datetime-local": "2026-12-31T18:30", month: "2026-12", week: "2026-W50" },
  number: "1234.5",
};
/** Writes in a field as typing does, in place of what it holds. Says what went wrong, if anything did. */
export function fill(el: HTMLElement, text: string): string | undefined {
  if (editor(el)) {
    getSelection()?.selectAllChildren(el);
    // The one way every rich text editor takes as typing. It keeps the page's own undo.
    document.execCommand(text ? "insertText" : "delete", false, text);
    const words = (s: string) => s.replace(/\s+/g, "");
    return words(el.innerText).includes(words(text)) ? undefined : "The editor didn't take this text.";
  }
  if (!typed(el) || el.readOnly) return "Not an editable text field.";
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const put = (value: string) => Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  const was = el.value;
  put(text);
  if (el.value !== text) {
    put(was);
    const form = FORMS[el.type];
    return `The field rejected this value${form ? `: it takes one written as ${form}` : ""}. It holds what it did before.`;
  }
  el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Without its spaces: the words of two elements side by side have none between them in `textContent`. */
export const loose = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
const plain = (s: string | null | undefined) => clean(s).normalize("NFKC").toLowerCase();
const SAYS = ["placeholder", "aria-label", "title", "name"];

const LETTER = /[\p{L}\p{M}]/u;
const DIGIT = /\p{N}/u;
/** Written with nothing between one word and the next. */
const JOINED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** Whether these two are of one word: “Ana” goes on in “Anabela” and “3” in “30”, but “C” doesn't in “C4”. */
const goesOn = (a = "", b = "") =>
  (DIGIT.test(a) && DIGIT.test(b)) || [a, b].every((c) => LETTER.test(c) && !JOINED.test(c));
/** Words as long as this are in a text by no accident, and what an agent was told of them may be cut anywhere. */
const LONG = 20;
/**
 * Whether a text has these words, whatever space there is between them, and not only their letters inside of others:
 * “Unpublish” doesn't say “Publish”. `open`: the last one may go on, as “Success” does in “Successfully saved”.
 */
export function holdsWords(text: string, words: string, open = false) {
  const [all, wanted] = [text.normalize("NFKC").toLowerCase(), loose(words)];
  const [first = ""] = wanted;
  for (let from = first ? all.indexOf(first) : -1; from >= 0; from = all.indexOf(first, from + 1)) {
    let [at, found] = [from, 0];
    for (; found < wanted.length && at < all.length; at++) {
      if (all[at] === wanted[found]) found++;
      else if (all[at]?.trim()) break;
    }
    if (found < wanted.length) continue;
    const ends = !goesOn(all[at - 1], all[at]) || (open && LETTER.test(all[at] ?? ""));
    if (wanted.length > LONG || (ends && !goesOn(all[from - 1], first))) return true;
  }
  return false;
}

/** Called just that, and not only something that holds those words. */
export const isNamed = (page: Look, el: HTMLElement, name: string) =>
  [page.label(el), ...SAYS.map((a) => el.getAttribute(a))].some((said) => plain(said) === plain(name));

/** The place and the name together are what it is called: `3 @ C4, step` is “C4, step 3”. */
export function isBoth(page: Look, el: HTMLElement, name: string, among: string) {
  const words = (text: string): string[] => plain(text).match(/[^\s,.;:()"“”]+/g) ?? [];
  const own = words(page.label(el));
  return [...words(name), ...words(among)].every((word) => own.includes(word));
}

/** Those of one name that stand among these words, or right after them. All, or `only` those, when no such words are there. */
export function standing(page: Look, all: HTMLElement[], among: string, only = false) {
  const places = all.map((el) => ({ el, ...page.around(el, all) }));
  const inside = places.filter((p) => holdsWords(p.inside, among));
  const near = inside.length ? inside : places.filter((p) => holdsWords(p.after, among));
  return near.length || only ? near.map((p) => p.el) : all;
}

/**
 * Those told apart by what stands further on in their own part, or by the name of a control that is in it or right
 * before it: a panel's settings, by the button that opened the panel. None when that says no more of one than of all.
 */
export function under(page: Look, all: HTMLElement[], among: string) {
  const parts = all.map((el) => ({ el, part: page.part(el, all) }));
  const [at, more] = named(page, "click", among);
  const ways = [
    ({ part }: { part: HTMLElement }) => holdsWords(page.plainText(part, 2_000), among),
    ({ part }: { part: HTMLElement }) =>
      !!at && !more && (part.contains(at) || !!part.previousElementSibling?.contains(at)),
  ];
  const [those = []] = ways.map((way) => parts.filter(way)).filter(({ length }) => length && length < all.length);
  return those.map(({ el }) => el);
}

/** “set Kit = 808” where the page has a button for each kit: those of that name in a group, or a row, it calls so. */
export function buttonsFor(page: Look, setting: string, value: string) {
  const isIt = (text = "") => plain(text.replace(/:$/, "")) === plain(setting);
  const heads = (el: HTMLElement) => {
    let row = el.parentElement;
    for (let n = 0; row && n < 3; n++, row = row.parentElement)
      if (isIt(page.plainText(row, 120).split("\n")[0])) return true;
    return false;
  };
  const all = named(page, "click", value).filter((el) => [undefined, "switch"].includes(takes(el)));
  return all.filter((el) => isIt(page.group(el)?.name) || heads(el));
}

/** A name as a picture shows a long one, with only its beginning: `Reserve pelo s…`. */
const CUT = /^(.{3,}?)\s*(?:…|\.{3})$/;
/** The controls a name fits for this action. `tab "Audio"`: as the page's list writes one, its kind before its name. */
export function named(page: Look, action: BrowserAction, name: string): HTMLElement[] {
  const [, kind, quoted, bare] = /^([a-z]+) (?:"(.+)"|(.+))$/.exec(name.trim()) ?? [];
  const own = quoted ?? bare;
  const isKind = (el: HTMLElement) => page.kind(el) === kind;
  const begins = (el: HTMLElement, by: string) => plain(page.label(el)).startsWith(plain(by));
  const [cut, ownCut] = [name.trim(), own ?? ""].map((said) => CUT.exec(said)?.[1]);
  const ways = [
    () => (quoted ? [] : called(page, action, name)),
    () => (own ? called(page, action, own, isKind) : []),
    () => (cut && !quoted ? called(page, action, cut, (el) => begins(el, cut), true) : []),
    () => (ownCut ? called(page, action, ownCut, (el) => isKind(el) && begins(el, ownCut), true) : []),
  ];
  for (const way of ways) {
    const found = way();
    if (found.length) return found;
  }
  return [];
}

/** The same words first, else the ones that hold them, else those that show them under another name. */
function called(
  page: Look,
  action: BrowserAction,
  name: string,
  only?: (el: HTMLElement) => boolean,
  isCut = false,
): HTMLElement[] {
  const wanted = plain(name);
  const letters = loose(name);
  // “Comment” is what “Comments (3)” says, and “Follow” isn't what “Following” does.
  const has = (text: string) =>
    isCut ? plain(text).includes(wanted) : [name, `${name.trim()}s`].some((words) => holdsWords(text, words));
  const partial: HTMLElement[] = [];
  const exact: HTMLElement[] = [];
  const shown: HTMLElement[] = [];
  const may = (el: HTMLElement) =>
    (page.calls(el).includes(letters) || el.hasAttribute("aria-labelledby")) && fits(action, el) && (!only || only(el));
  for (const el of page.controls(may)) {
    if (isNamed(page, el, name)) exact.push(el);
    else if (has(page.label(el))) partial.push(el);
    else if (has(page.shows(el))) shown.push(el);
  }
  const all = exact.length ? exact : partial.length ? partial : shown;
  // A value goes in a field before it turns a switch that shares its name.
  const fields = action === "set" && all.length > 1 ? all.filter((el) => takes(el) !== "switch") : [];
  const found = fields.length ? fields : all;
  if (found.length < 2) return found;
  // A dialog over the page is what a person would mean.
  const inDialog = found.filter((el) => dialogFor(el));
  if (inDialog.length === 1) return inDialog;
  // One control inside another that carries the same words, as a label's button in a card's link.
  return found.filter((el) => !found.some((other) => other !== el && el.contains(other)));
}
