import { clean, look, SECRET } from "./dom";
import { amountIn } from "./value";

/**
 * How to find one value again on another day (ADR 0341 §6): several ways to say where it is, the surest first. Inside
 * an open shadow tree, `within` finds its host.
 */
export interface Locator {
  tries: string[];
  within?: Locator;
}

/** Names a build makes up (`css-1q2w3e`, `sc-fzXyz1`, `r_4f`) change with the next one. */
const steady = (name: string) =>
  name.length < 40 && !/\d{3,}|[a-z]\d[a-z]|^\d|[_-][a-zA-Z0-9]*\d[a-zA-Z0-9]*$/i.test(name);
const NAMED = ["data-testid", "data-test", "data-qa", "itemprop", "name", "aria-label"];

export function locate(el: Element): Locator {
  const root = el.getRootNode() as Document | ShadowRoot;
  const only = (selector: string) => {
    try {
      return root.querySelectorAll(selector).length === 1;
    } catch {
      return false;
    }
  };
  const own = (node: Element) => {
    const tag = CSS.escape(node.localName);
    const names = [...node.classList].filter(steady).slice(0, 3);
    return [
      node.id && steady(node.id) ? `#${CSS.escape(node.id)}` : "",
      ...NAMED.flatMap((name) => {
        const value = node.getAttribute(name);
        return value && value.length < 60 && !/\d/.test(value) ? [`${tag}[${name}=${JSON.stringify(value)}]`] : [];
      }),
      names.length ? `${tag}${names.map((c) => `.${CSS.escape(c)}`).join("")}` : "",
    ].filter(Boolean);
  };
  const step = (node: Element) => {
    const alike = [...(node.parentNode?.children ?? [])].filter((n) => n.localName === node.localName);
    return `${CSS.escape(node.localName)}${alike.length > 1 ? `:nth-of-type(${alike.indexOf(node) + 1})` : ""}`;
  };
  const tries = own(el).filter(only);
  // Down from the nearest thing around it that has a name of its own, then from the top of the page.
  let path = step(el);
  let anchored = false;
  for (let up = el.parentElement; up; up = up.parentElement) {
    const name = anchored ? undefined : own(up).find(only);
    if (name && only(`${name} > ${path}`)) {
      tries.push(`${name} > ${path}`);
      anchored = true;
    }
    path = `${step(up)} > ${path}`;
  }
  if (only(path)) tries.push(path);
  return {
    tries: [...new Set(tries)].slice(0, 6),
    ...(root instanceof ShadowRoot ? { within: locate(root.host) } : {}),
  };
}

function find({ tries, within }: Locator): HTMLElement | null {
  const root = within ? find(within)?.shadowRoot : document;
  for (const selector of root ? tries : []) {
    const [el, more] = root?.querySelectorAll<HTMLElement>(selector) ?? [];
    if (el && !more) return el;
  }
  return null;
}

/** The words in sight inside it, pieces of one line put together as the page shows them. */
function lineOf(el: HTMLElement, limit = 200) {
  const page = look();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let text = "";
  let line: Element | null = null;
  for (let node = walker.nextNode(), n = 0; node && n < 2000 && text.length < limit; node = walker.nextNode(), n++) {
    const parent = node.parentElement;
    if (!node.textContent?.trim() && !text) continue;
    if (!parent || parent.closest(`script,style,noscript,template,textarea,select,svg,${SECRET}`)) continue;
    if (!page.visible(parent)) continue;
    let block: Element = parent;
    while (block !== el && block.parentElement && getComputedStyle(block).display === "inline")
      block = block.parentElement;
    if (line && block !== line) text += " ";
    line = block;
    text += node.textContent ?? "";
  }
  return text.replace(/\s+/g, " ").trim().slice(0, limit);
}
/** What it says. Null where there is nothing in sight, or where something private is. */
export const saidBy = (el: HTMLElement) => (look().sensitive(el) ? null : lineOf(el) || null);
export function readValue(locator: Locator) {
  const el = find(locator);
  return el && saidBy(el);
}

/**
 * The value a person means by a spot: what is there, and around it only until it says something whole. Shops write
 * one price as three pieces.
 */
export function valueAt(at: Element | null): HTMLElement | null {
  let el = at instanceof HTMLElement ? at : (at?.closest("svg")?.parentElement ?? null);
  for (let i = 0; el && i < 5; i++) {
    const text = saidBy(el);
    const amount = text ? amountIn(text) : null;
    if (text && (!amount || amount.places || /[^\d\s.,]/.test(text))) break;
    const up: HTMLElement | null = el.parentElement;
    const said = up && up !== document.body ? saidBy(up) : null;
    if (!up || (said?.length ?? 0) > 40 || (text && !getComputedStyle(el).display.startsWith("inline"))) break;
    el = up;
  }
  return el && el !== document.body && el !== document.documentElement && saidBy(el) ? el : null;
}

/** The words beside a value on its line, or what the page calls it. */
export function besideValue(el: HTMLElement) {
  const own = saidBy(el) ?? "";
  const named = el.getAttribute("aria-label");
  if (named && !named.includes(own)) return clean(named).slice(0, 60);
  let up = el.parentElement;
  for (let i = 0; up && up !== document.body && i < 2; i++, up = up.parentElement) {
    const rest = lineOf(up).replace(own, " ").trim();
    if (rest.length > 60) return "";
    if (/\p{L}{2}/u.test(rest)) return clean(rest);
  }
  return "";
}
