import { CONTROLS, clean, defaultSubmitter, editor, focusOn, type Look } from "./dom";
import { type Point, pointOn } from "./drag";

/** What a person's hand does on a page, as the events it makes there. */

/** A mouse at a point, for the events of one press. A click without its count reads as the keyboard's. */
const mouse = ([x, y]: Point, count = 1, more: MouseEventInit = {}) => {
  const at = {
    ...more,
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    clientX: x,
    clientY: y,
    button: 0,
    // A page that answered the pointer already would answer twice.
    detail: count,
  };
  return { at, pointer: { ...at, detail: 0, pointerId: 1, pointerType: "mouse", isPrimary: true } };
};

/**
 * A click, in its order: menus often open on the pointer and not on the click. `on`: what of the control is at the
 * point, when it isn't clicked in its middle. `more`: a key held with it. False: the page keeps the press for itself.
 */
export function press(
  control: HTMLElement,
  count = 1,
  point = pointOn(control),
  on = control,
  more: MouseEventInit = {},
) {
  const { at, pointer } = mouse(point, count, more);
  // A mouse gets somewhere before it presses: some lists ignore the press of one that never moved.
  on.dispatchEvent(new PointerEvent("pointermove", pointer));
  on.dispatchEvent(new MouseEvent("mousemove", { ...at, detail: 0 }));
  on.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
  const free = on.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 }));
  if (free) focusOn(control);
  on.dispatchEvent(new PointerEvent("pointerup", pointer));
  on.dispatchEvent(new MouseEvent("mouseup", at));
  on.dispatchEvent(new PointerEvent("click", { ...pointer, detail: count }));
  if (count === 2) on.dispatchEvent(new MouseEvent("dblclick", at));
  return free;
}

/**
 * A finger on a key of an instrument, down or up. The click comes as it goes down: a key that answers nothing else would
 * sound as late as it is held long. It takes no focus: a page with an instrument has shortcuts of its own there.
 */
export function finger(key: HTMLElement, down: boolean) {
  const { at, pointer } = mouse(pointOn(key));
  if (down) {
    key.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
    key.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 }));
    key.dispatchEvent(new PointerEvent("click", { ...pointer, detail: 1 }));
    return;
  }
  key.dispatchEvent(new PointerEvent("pointerup", pointer));
  key.dispatchEvent(new MouseEvent("mouseup", at));
}

const KEYS: Record<string, number> = {
  Enter: 13,
  Escape: 27,
  Tab: 9,
  ArrowUp: 38,
  ArrowDown: 40,
  ArrowLeft: 37,
  ArrowRight: 39,
  Space: 32,
};

export function keyed(el: HTMLElement, name: string, page: Look) {
  const key = name === "Space" ? " " : name;
  const fire = (type: string) =>
    el.dispatchEvent(
      new KeyboardEvent(type, {
        key,
        code: name,
        keyCode: KEYS[name],
        bubbles: true,
        cancelable: true,
        composed: true,
      } as KeyboardEventInit),
    );
  if (fire("keydown") && el.isConnected) {
    const presses =
      'a,button,summary,[role="button"],input[type="checkbox"],input[type="radio"],input[type="button"],input[type="submit"]';
    if ((key === "Enter" || key === " ") && el.matches(presses)) el.click();
    else if (key === "Enter" && el instanceof HTMLInputElement) el.form?.requestSubmit(defaultSubmitter(el));
    else if (key === "Enter" && editor(el)) document.execCommand("insertParagraph");
    else if (key === "Tab") {
      const items = Array.from(document.querySelectorAll<HTMLElement>(CONTROLS)).filter(page.usable);
      const next = items[items.indexOf(el) + 1];
      if (next) focusOn(next);
    }
  }
  fire("keyup");
}

/** Where the focus is, as the key a person presses, or else on `el`. */
export function pressEscape(page: Look, el = document.body) {
  const at = document.activeElement;
  keyed(at instanceof HTMLElement && at !== document.body ? at : el, "Escape", page);
}

const optionsOf = (el: HTMLSelectElement) => Array.from(el.options).filter((o) => !o.matches(":disabled"));
/** The option of the browser's own list that these words are. */
export function optionOf(el: HTMLSelectElement, text: string) {
  const [options, wanted] = [optionsOf(el), clean(text)];
  return (
    options.find((o) => clean(o.label) === wanted) ??
    options.find((o) => clean(o.label).toLowerCase() === wanted.toLowerCase())
  );
}
/** Picks an option of the browser's own list. Says what went wrong, if anything did. */
export function choose(el: HTMLElement, text: string): string | undefined {
  if (!(el instanceof HTMLSelectElement)) return "Not a select control. Click it, then click the option.";
  const choice = optionOf(el, text);
  if (!choice)
    return `No option has that name. It has: ${optionsOf(el)
      .slice(0, 30)
      .map((o) => clean(o.label))
      .join(" | ")}`;
  el.selectedIndex = choice.index;
  changed(el);
}
function changed(el: HTMLElement) {
  el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

const MOVES = 300;
/** Moves a slider to a value: the browser's own at once, one the page draws with the keys a person would use. */
export async function slide(el: HTMLElement, text: string, page: Look): Promise<string | undefined> {
  if (el instanceof HTMLInputElement) {
    const isColor = el.type === "color";
    const wanted = isColor ? text.trim().toLowerCase() : numberIn(text);
    if (wanted === undefined) return "A slider takes a number.";
    const put = (value: string) =>
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value);
    const [was, min, max] = [el.value, Number(el.min || 0), Number(el.max || 100)];
    put(String(wanted));
    // The browser takes another in place of one it can't: the last of its numbers, or black.
    const isOut = typeof wanted === "number" ? wanted < min || wanted > max : el.value !== wanted;
    if (isOut) {
      put(was);
      return isColor ? "A colour is written as #1a2b3c." : `It goes from ${min} to ${max}.`;
    }
    changed(el);
    return isColor || Number(el.value) === wanted ? undefined : `It stands at ${el.value}, as near as its steps get.`;
  }
  const wanted = numberIn(text);
  const now = () => Number(el.getAttribute("aria-valuenow"));
  if (wanted === undefined || !el.hasAttribute("aria-valuenow")) return "A slider takes a number.";
  let left = Math.abs(wanted - now());
  for (let i = 0; i < MOVES && left > 0; i++) {
    keyed(el, wanted > now() ? "ArrowRight" : "ArrowLeft", page);
    // The page draws its new value before the next key.
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    const next = Math.abs(wanted - now());
    // One step less far, or as near as its steps get.
    if (next >= left) break;
    left = next;
  }
  return left > 0 ? `It stands at ${el.getAttribute("aria-valuetext") ?? now()}.` : undefined;
}
const numberIn = (text: string) => {
  const found = /-?\d+(?:[.,]\d+)?/.exec(text.replace("−", "-"))?.[0];
  return found === undefined ? undefined : Number(found.replace(",", "."));
};
