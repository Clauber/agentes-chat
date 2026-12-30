import { PAGE_LIMITS } from "@agenteschat/adapters/browser-device";
import { actionTone } from "@agenteschat/ui/agent/engine";
import { cut } from "./cut";
import { CONTROLS, clean, editor, fill, focused, look, SECRET, typed } from "./dom";
import { drawFace } from "./face";
import { besideValue, type Locator, locate, readValue, saidBy, valueAt } from "./locate";
import type { FromPage, PageAct, ToPage } from "./protocol";
import { isPrice } from "./value";

/**
 * What the person has on the page in front while the panel is open (ADR 0341 §4): buttons beside the words they select,
 * a way to point at one thing, and the agent's words in the field they are writing in. It offers and shows, and the
 * panel alone sends. Its own shadow tree is closed, only a real click counts, and it goes away with the panel.
 */
const world = globalThis as typeof globalThis & { agentesTools?: AbortController };
// The one before it: from another opening of the panel, or from before an update of the extension.
world.agentesTools?.abort();
const life = new AbortController();
world.agentesTools = life;
const { signal } = life;

type Put = { el: HTMLElement; before: string; after: string; text: string };

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "tools" && port.sender?.id === chrome.runtime.id && !signal.aborted) serve(port);
});
// The browser looks at a watched value in a tab of its own (ADR 0341 §6). It reads that one thing.
chrome.runtime.onMessage.addListener((message: { type?: string; locator?: Locator }, sender, answer) => {
  if (signal.aborted || sender.id !== chrome.runtime.id || message.type !== "value" || !message.locator) return;
  answer(readValue(message.locator));
});

const written = (el: HTMLElement) => (typed(el) ? el.value : el.innerText.trim());
/** Room for a whole answer, as a reply box has. A search box never takes words by itself. */
const roomy = (el: HTMLElement) => el instanceof HTMLTextAreaElement || editor(el);
/** The field in use: ordinary text, never a private one. */
function active(): HTMLElement | undefined {
  const el = focused();
  if (!el) return;
  const root = el.isContentEditable
    ? (el.closest<HTMLElement>('[contenteditable]:not([contenteditable="false"])') ?? el)
    : el;
  if (!(typed(root) || editor(root)) || (typed(root) && root.readOnly) || !look().usable(root)) return;
  return root;
}

/** The markup of one element, without scripts, drawings, what was typed, or anything private. */
function markup(el: HTMLElement) {
  const copy = el.cloneNode(true) as HTMLElement;
  for (const node of copy.querySelectorAll(`script,style,noscript,template,iframe,${SECRET}`)) node.remove();
  for (const node of copy.querySelectorAll("svg")) node.replaceChildren();
  for (const node of [copy, ...copy.querySelectorAll("*")])
    for (const { name, value } of [...node.attributes])
      if (name === "value" || name.startsWith("on") || value.length > 300 || /^data:/i.test(value))
        node.removeAttribute(name);
  for (const node of copy.querySelectorAll("textarea")) node.textContent = "";
  const path: string[] = [];
  for (let at: Element | null = el; at && at !== document.body && path.length < 6; at = at.parentElement)
    path.unshift(
      at.localName +
        (at.id
          ? `#${at.id}`
          : [...at.classList]
              .slice(0, 2)
              .map((c) => `.${c}`)
              .join("")),
    );
  return cut(`<!-- ${path.join(" > ")} -->\n${copy.outerHTML.replace(/\n\s*\n+/g, "\n")}`, PAGE_LIMITS.html);
}

/** What a person means by a spot: the control on it, or the line of the page it is in rather than one word of it. */
function meant(at: Element | null): HTMLElement | null {
  let el = at instanceof HTMLElement ? at : (at?.closest("svg")?.parentElement ?? null);
  const control = el?.closest<HTMLElement>(CONTROLS);
  if (control) return control;
  while (el?.parentElement && el.parentElement !== document.body) {
    const up = el.parentElement;
    const [inner, outer] = [el.getBoundingClientRect(), up.getBoundingClientRect()];
    const inline = getComputedStyle(el).display.startsWith("inline");
    const oneLine = outer.height <= inner.height * 1.7 && outer.width <= innerWidth * 0.6;
    if (!(inline || oneLine) || up.querySelector(CONTROLS) || (up.textContent ?? "").trim().length > 160) break;
    el = up;
  }
  return el === document.documentElement || el === document.body ? null : el;
}
function nameOf(el: HTMLElement) {
  const page = look();
  const text = el.matches(CONTROLS) ? page.label(el) : page.plainText(el, 200).split("\n")[0];
  return cut(clean(text), 60) || page.label(el);
}

/** A piece of what is in sight around the element, for a small picture that shows it. */
function viewOf(el: HTMLElement) {
  const { left, top, width, height } = el.getBoundingClientRect();
  const wide = Math.min(innerWidth, Math.max(420, width * 1.3));
  const tall = Math.min(innerHeight, wide * 0.66);
  const x = Math.max(0, Math.min(innerWidth - wide, left + width / 2 - wide / 2));
  const y = Math.max(0, Math.min(innerHeight - tall, top + height / 2 - tall / 2));
  const part = (px: number, of: number) => `${((px / of) * 100).toFixed(2)}%`;
  const [right, bottom] = [innerWidth - x - wide, innerHeight - y - tall];
  return `inset(${part(y, innerHeight)} ${part(right, innerWidth)} ${part(bottom, innerHeight)} ${part(x, innerWidth)})`;
}

const SHEET = `
:host{all:initial}
*{box-sizing:border-box}
.bar{position:fixed;display:flex;align-items:center;gap:2px;padding:4px;border-radius:14px;background:Canvas;color:CanvasText;
 box-shadow:0 0 0 1px color-mix(in srgb,CanvasText 12%,transparent),0 10px 30px #0003,0 2px 6px #0001;font:600 14px/20px system-ui,sans-serif}
.bar button{all:unset;box-sizing:border-box;padding:6px 11px;border-radius:10px;cursor:pointer;white-space:nowrap}
.bar button:hover{background:color-mix(in srgb,CanvasText 8%,transparent)}
.bar button:focus-visible{box-shadow:0 0 0 2px var(--tone)}
.bar canvas{margin:0 4px 0 2px}
.mark{position:fixed;left:0;top:0;border:3px solid var(--tone);border-radius:10px;pointer-events:none}
.mark[data-name]::after{content:attr(data-name);position:absolute;left:calc(100% + 12px);top:50%;translate:0 -50%;padding:4px 9px;border-radius:7px;
 background:var(--tone);color:#fff;font:600 13px/18px system-ui,sans-serif;white-space:nowrap}
.mark.tight[data-name]::after{left:auto;right:0;top:calc(100% + 8px);translate:none}
.put{border:0;background:color-mix(in srgb,var(--tone) 16%,transparent);transition:opacity .4s}
.shield{position:fixed;inset:0;cursor:crosshair}
[hidden]{display:none}
@media (prefers-reduced-motion:no-preference){
 .bar:not([hidden]){animation:in .12s ease-out}
 .mark.aim{transition:transform .09s ease-out,width .09s ease-out,height .09s ease-out}
 @keyframes in{from{opacity:0;translate:0 4px}}
}`;

function serve(port: chrome.runtime.Port) {
  const host = document.createElement("div");
  host.style.cssText =
    "all:initial!important;position:fixed!important;inset:0 auto auto 0!important;width:0!important;height:0!important;z-index:2147483647!important;color-scheme:light dark!important";
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(SHEET);
  root.adoptedStyleSheets = [sheet];
  const make = (name: string) => {
    const el = document.createElement("div");
    el.className = name;
    el.hidden = true;
    root.append(el);
    return el;
  };
  const shield = make("shield");
  const mark = make("mark");
  const bar = make("bar");
  const over = new AbortController();
  const on = AbortSignal.any([over.signal, signal]);
  const listen = <K extends keyof DocumentEventMap>(
    type: K,
    heard: (event: DocumentEventMap[K]) => void,
    options: AddEventListenerOptions = {},
  ) => document.addEventListener(type, heard, { capture: true, signal: on, ...options });
  const say = (message: FromPage) => {
    try {
      port.postMessage(message);
    } catch {
      over.abort();
    }
  };
  let barOn = false;
  let marked: HTMLElement | undefined;
  let frame = 0;
  let fade = 0;

  /** Around an element, wherever the page scrolls it to. */
  function follow() {
    cancelAnimationFrame(frame);
    if (!marked?.isConnected) {
      mark.hidden = true;
      return;
    }
    const box = marked.getBoundingClientRect();
    mark.hidden = !box.width || !box.height;
    mark.style.width = `${box.width + 12}px`;
    mark.style.height = `${box.height + 12}px`;
    mark.style.transform = `translate(${box.left - 6}px,${box.top - 6}px)`;
    frame = requestAnimationFrame(follow);
  }
  function show(el: HTMLElement | undefined, kind = "") {
    clearTimeout(fade);
    mark.className = `mark ${kind}`;
    delete mark.dataset.name;
    mark.style.opacity = "1";
    marked = el;
    follow();
  }

  // The words they selected.
  function selected() {
    const selection = getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const text = selection.toString().trim();
    const range = selection.getRangeAt(0);
    const at = range.commonAncestorContainer;
    const el = at instanceof HTMLElement ? at : at.parentElement;
    if (text.length < 2 || !el || el.isContentEditable || el.closest(`input,textarea,${SECRET}`)) return;
    return { text: cut(text, PAGE_LIMITS.selection), range };
  }
  function offer() {
    const found = barOn && shield.hidden ? selected() : undefined;
    bar.hidden = !found;
    if (!found) return;
    const lines = [...found.range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
    const last = lines.at(-1);
    if (!last || last.bottom < 0 || last.top > innerHeight) {
      bar.hidden = true;
      return;
    }
    const { width, height } = bar.getBoundingClientRect();
    const beside = last.right + 12 + width < innerWidth;
    const x = beside ? last.right + 12 : Math.max(8, Math.min(last.right, innerWidth - 8) - width);
    const y = beside ? last.top + last.height / 2 - height / 2 + 6 : last.bottom + 8;
    bar.style.left = `${x}px`;
    bar.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
  }
  const soon = () => setTimeout(offer, 10);
  listen("pointerup", (event) => {
    if (event.isTrusted && event.target !== host) soon();
  });
  listen("keyup", (event) => {
    if (event.isTrusted && (event.shiftKey || event.key === "Shift")) soon();
  });
  listen("selectionchange", () => {
    if (!bar.hidden && !selected()) bar.hidden = true;
  });
  listen("scroll", () => !bar.hidden && offer(), { passive: true });
  listen("keydown", (event) => {
    if (event.key !== "Escape" || !event.isTrusted) return;
    if (!shield.hidden) {
      event.preventDefault();
      event.stopImmediatePropagation();
      aim(false);
      say({ type: "unpicked" });
    }
    bar.hidden = true;
  });
  // Pressing a button of the bar keeps the words selected.
  bar.addEventListener("pointerdown", (event) => event.preventDefault());
  bar.addEventListener("mousedown", (event) => event.preventDefault());

  // Pointing at one thing.
  let under: HTMLElement | null = null;
  let wanted: Extract<ToPage, { type: "pick" }>["value"];
  function aim(start: boolean, value?: typeof wanted) {
    shield.hidden = !start;
    wanted = value;
    bar.hidden = true;
    under = null;
    show(undefined);
  }
  const below = (x: number, y: number) => {
    let el = document.elementsFromPoint(x, y).find((e) => e !== host) ?? null;
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return wanted ? valueAt(el) : meant(el);
  };
  shield.addEventListener("pointermove", ({ clientX, clientY }) => {
    const el = below(clientX, clientY);
    if (el === under) return;
    under = el;
    show(el ?? undefined, "aim");
  });
  shield.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const el = below(event.clientX, event.clientY);
    if (!event.isTrusted || !el) return;
    const page = look();
    if (page.sensitive(el)) return;
    if (wanted) {
      const value = saidBy(el) ?? "";
      const name = isPrice(value) ? wanted.price : wanted.other;
      aim(false);
      show(el);
      mark.dataset.name = name;
      mark.classList.toggle("tight", el.getBoundingClientRect().right + 40 + name.length * 9 > innerWidth);
      say({ type: "value", value, label: besideValue(el), locator: locate(el) });
      return;
    }
    aim(false);
    show(el);
    const hidden = [...document.querySelectorAll<HTMLElement>(SECRET)].some((field) => page.visible(field));
    // Two frames on, the page is drawn with the mark on it and without the shield.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        say({
          type: "picked",
          element: { label: nameOf(el), html: markup(el) },
          view: hidden ? undefined : viewOf(el),
        }),
      ),
    );
  });

  // Words in the field they are writing in.
  let last: Put | undefined;
  let told = "";
  /** The one they were last in: selecting words elsewhere on the page takes the focus from it. */
  let kept: HTMLElement | undefined;
  function writing() {
    const now = active();
    if (now) kept = now;
    else if (kept && !(kept.isConnected && look().usable(kept))) kept = undefined;
    return kept;
  }
  function tellField() {
    const el = writing();
    const now: FromPage = { type: "field", here: !!el, ready: !!el && roomy(el) && !written(el) };
    if (JSON.stringify(now) === told) return;
    told = JSON.stringify(now);
    say(now);
  }
  function put(text: string, auto: boolean) {
    const el = writing();
    if (!el || (auto && !roomy(el))) return false;
    // Our own words, as we left them, give way to the next version.
    if (last?.el === el && written(el) === last.after) undo();
    else if (auto && written(el)) return false;
    const before = written(el);
    if (!before) {
      if (fill(el, text)) return false;
    } else if (typed(el)) {
      const [from, to] = [el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length];
      el.setRangeText(text, from, to, "end");
      el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text }));
    } else {
      el.focus({ preventScroll: true });
      document.execCommand("insertText", false, text);
    }
    last = { el, before, after: written(el), text };
    el.scrollIntoView({ block: "nearest", behavior: "instant" });
    show(el, "put");
    fade = window.setTimeout(() => {
      mark.style.opacity = "0";
      fade = window.setTimeout(() => show(undefined), 450);
    }, 6000);
    return written(el) !== before;
  }
  function undo() {
    const was = last;
    last = undefined;
    show(undefined);
    if (!was?.el.isConnected || written(was.el) !== was.after) return false;
    was.el.focus({ preventScroll: true });
    if (editor(was.el)) {
      document.execCommand("undo");
      if (written(was.el) !== was.before) fill(was.el, was.before);
    } else fill(was.el, was.before);
    return written(was.el) === was.before;
  }
  // An agent's hand moves it too, as events of its own when the person is elsewhere: that is no field of the person's.
  listen("focusin", (event) => event.isTrusted && tellField());
  listen("focusout", (event) => event.isTrusted && setTimeout(tellField));
  listen("input", tellField);

  port.onMessage.addListener((message: ToPage) => {
    if (message.type === "look") {
      host.style.setProperty("--tone", actionTone(message.color));
      barOn = message.bar;
      const button = ([act, words]: [PageAct, string]) => {
        const el = document.createElement("button");
        el.type = "button";
        el.textContent = words;
        el.addEventListener("click", (event) => {
          const found = selected();
          if (!event.isTrusted || !found) return;
          bar.hidden = true;
          say({ type: "act", act, selection: found.text });
        });
        return el;
      };
      bar.replaceChildren(drawFace(message.face, 28), ...message.acts.map(button));
      offer();
    } else if (message.type === "pick") aim(message.on, message.value);
    else if (message.type === "unmark") show(undefined);
    else if (message.type === "put") say({ type: "done", id: message.id, ok: put(message.text, message.auto) });
    else if (message.type === "undo") say({ type: "done", id: message.id, ok: undo() });
  });
  const end = () => {
    over.abort();
    cancelAnimationFrame(frame);
    clearTimeout(fade);
    host.remove();
  };
  port.onDisconnect.addListener(end);
  signal.addEventListener("abort", end);
  document.documentElement.append(host);
  tellField();
}
