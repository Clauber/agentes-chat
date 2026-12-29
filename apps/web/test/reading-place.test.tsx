import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { keys, type Message } from "@agenteschat/client";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { ADA_ID, createFakeApi, GENERAL_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

// Reading an agent's answer taller than the list: messages that come below never move it. Safari, and the Mac app
// with it, holds no place by itself when rows above come or go, and here nothing does either.

const LIST = 500;
/** Whether a long message's words are as tall as they are, so it folds. */
let folds = false;
const isLong = (el: Element) => el.getAttribute("data-message-id")?.startsWith("long") === true;
const tall = (el: Element) => (isLong(el) ? (el.querySelector(".msg-clip--cut") ? 600 : 1500) : 100);

/** Each row 100 px, a long answer 1500 (600 folded), the "Novas" line 20, one under the other in a list 500 px tall. */
function layOut() {
  const proto = HTMLElement.prototype as {
    getBoundingClientRect(): DOMRect;
    clientHeight: number;
    scrollHeight: number;
    offsetHeight: number;
  };
  const isList = (el: Element) => el.classList.contains("channel__messages");
  const isLine = (el: Element) => el.classList.contains("channel__unread");
  const inList = (el: Element) => isLine(el) || el.classList.contains("ac-msg");
  const height = (el: Element) => (isLine(el) ? 20 : tall(el));
  const words = (el: Element) => (folds && el.matches(".msg-clip") && isLong(el.closest(".ac-msg") ?? el) ? 1500 : 0);
  const stack = (list: Element) => [...list.querySelectorAll(".ac-msg, .channel__unread")];
  const own = proto.getBoundingClientRect;
  proto.getBoundingClientRect = function (this: HTMLElement) {
    if (isList(this)) return { top: 0, bottom: LIST, height: LIST, left: 0, right: 800, width: 800 } as DOMRect;
    const list = this.closest<HTMLElement>(".channel__messages");
    if (!list || !inList(this)) return own.call(this);
    let top = -list.scrollTop;
    for (const row of stack(list)) {
      if (row === this) break;
      top += height(row);
    }
    return { top, bottom: top + height(this), height: height(this), left: 0, right: 800, width: 800 } as DOMRect;
  };
  const sizes = {
    clientHeight: (el: Element) => (isList(el) ? LIST : 0),
    offsetHeight: (el: Element) => (inList(el) ? height(el) : 0),
    scrollHeight: (el: Element) => (isList(el) ? stack(el).reduce((sum, row) => sum + height(row), 0) : words(el)),
  };
  const kept = Object.keys(sizes).map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)] as const);
  for (const [name, size] of Object.entries(sizes))
    Object.defineProperty(proto, name, {
      configurable: true,
      get(this: HTMLElement) {
        return size(this);
      },
    });
  return () => {
    delete (proto as Partial<typeof proto>).getBoundingClientRect;
    for (const [name, was] of kept) {
      if (was) Object.defineProperty(proto, name, was);
      else Reflect.deleteProperty(proto, name);
    }
  };
}

let undo = () => {};
let later = 0;
beforeEach(() => {
  later = 0;
  folds = false;
  const now = Date.now.bind(Date);
  const clock = spyOn(Date, "now").mockImplementation(() => now() + later);
  const layout = layOut();
  undo = () => {
    layout();
    clock.mockRestore();
  };
});
afterEach(() => {
  cleanup();
  undo();
});

const line = (id: string, minute: number, agent = false): Message => ({
  id,
  channelId: GENERAL_ID,
  threadId: null,
  author: agent ? { type: "agent", id: ADA_ID } : { type: "person", id: "u-joao" },
  body: `Mensagem ${id}`,
  mentionedAgentIds: [],
  agentRunId: null,
  createdAt: new Date(Date.UTC(2026, 9, 1, 8, minute)).toISOString(),
});

/** #general at its end, 60 messages in and open for a while; `comes` brings one more. */
async function open(messages = Array.from({ length: 60 }, (_, i) => line(`m-${i}`, i))) {
  const state = seedState();
  state.messages = messages;
  const app = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: createFakeApi(state) });
  await settle(10);
  later += 5000;
  let minute = 60;
  const comes = async (id: string, agent = false) => {
    await act(async () => {
      app.services.queryClient.setQueryData<Message[]>(keys.messages(ORG_ID, GENERAL_ID), (list) => [
        ...(list ?? []),
        line(id, minute++, agent),
      ]);
    });
    await settle(4);
  };
  return { list: screen().getByRole("region", { name: "Mensagens" }), comes };
}

const top = (id: string) => document.querySelector(`[data-message-id="${id}"]`)?.getBoundingClientRect().top;

async function scrollTo(list: HTMLElement, to: number) {
  await act(async () => {
    fireEvent.wheel(list, { deltaY: to - list.scrollTop });
    list.scrollTop = to;
    fireEvent.scroll(list);
  });
  await settle(4);
}

test("a long answer held at its first line stays there as more messages come under it", async () => {
  const { list, comes } = await open();
  await comes("long-1", true);
  const stood = top("long-1") as number;
  // Its first line near the top, the rest of it under the fold.
  expect(stood).toBeGreaterThanOrEqual(0);
  expect(stood).toBeLessThan(40);
  for (const id of ["a", "b", "c", "d"]) {
    await comes(id);
    expect(top("long-1")).toBe(stood);
  }
  expect(list.scrollTop + list.clientHeight).toBeLessThan(list.scrollHeight);
});

test("still for a while inside a long answer, past the new messages line: the next message leaves the person there", async () => {
  const { list, comes } = await open();
  await scrollTo(list, list.scrollTop - 300);
  await comes("long-1", true);
  const divider = document.querySelector(".channel__unread");
  expect(divider?.nextElementSibling?.getAttribute("data-message-id")).toBe("long-1");
  await scrollTo(list, list.scrollTop + (top("long-1") as number) + 600);
  expect(top("long-1")).toBe(-600);
  later += 25_000;
  await comes("b");
  expect(top("long-1")).toBe(-600);
});

test("still for a while above the new messages line: the next message takes the person down to it", async () => {
  const { list, comes } = await open();
  await scrollTo(list, list.scrollTop - 700);
  await comes("long-1", true);
  expect(top("long-1")).toBeGreaterThan(LIST);
  later += 25_000;
  await comes("b");
  expect(top("long-1")).toBeGreaterThanOrEqual(0);
  expect(top("long-1")).toBeLessThan(80);
});

// The browser runs a page's observers in the order they first had something to watch: how the conversation opened.
test.each(["before", "after"])(
  "Safari: a long message lands above what is read, folds %s the page looks, and the place is kept",
  async (when) => {
    const supports = spyOn(Object.getPrototypeOf(CSS) as typeof CSS, "supports").mockImplementation(
      (property: string) => property !== "overflow-anchor",
    );
    const native = globalThis.ResizeObserver;
    const observers: { tell: ResizeObserverCallback; of: Set<Element> }[] = [];
    globalThis.ResizeObserver = class {
      of = new Set<Element>();
      constructor(tell: ResizeObserverCallback) {
        observers.push({ tell, of: this.of });
      }
      observe(el: Element) {
        this.of.add(el);
      }
      unobserve(el: Element) {
        this.of.delete(el);
      }
      disconnect() {
        this.of.clear();
      }
    } as unknown as typeof ResizeObserver;
    folds = true;
    try {
      const { list } = await open(Array.from({ length: 60 }, (_, i) => line(i === 30 ? "long-30" : `m-${i}`, i)));
      const first = list.querySelector(".ac-msg")?.getAttribute("data-message-id") as string;
      expect(list.querySelector('[data-message-id="long-30"]')).toBeNull();
      await scrollTo(list, 0);
      const row = await waitFor(() => {
        const long = list.querySelector<HTMLElement>('[data-message-id="long-30"]');
        expect(long).not.toBeNull();
        return long as HTMLElement;
      });
      await waitFor(() => expect(list.scrollTop).toBeGreaterThan(0));
      expect(top(first)).toBe(0);
      expect(row.offsetHeight).toBe(1500);
      // One frame: each observer is told once, of the sizes from before any of them ran.
      const words = row.querySelector(".msg-clip") as HTMLElement;
      const folding = observers.filter(({ of }) => of.has(words));
      const page = observers.filter(({ of }) => of.has(row));
      expect([folding.length, page.length]).toEqual([1, 1]);
      const entry = (target: Element, blockSize: number) =>
        ({ target, borderBoxSize: [{ blockSize }] }) as unknown as ResizeObserverEntry;
      const short = row.nextElementSibling as HTMLElement;
      await act(async () => {
        for (const { tell, of } of when === "before" ? [...folding, ...page] : [...page, ...folding])
          tell(of.has(row) ? [entry(row, 1500), entry(short, 100)] : [entry(words, 1500)], {} as ResizeObserver);
      });
      expect(row.offsetHeight).toBe(600);
      await waitFor(() => expect(list.dataset.anchorHeld).toBeUndefined());
      expect(top(first)).toBe(0);
      // Skipped off screen from here on (`data-sized`), at the height the browser saw last: not the whole one's.
      expect(short.dataset.sized).toBe("");
      expect(row.dataset.sized).toBeUndefined();
      await act(async () => page[0]?.tell([entry(row, 600)], {} as ResizeObserver));
      expect(row.dataset.sized).toBe("");
      expect(top(first)).toBe(0);
    } finally {
      globalThis.ResizeObserver = native;
      supports.mockRestore();
    }
  },
);
