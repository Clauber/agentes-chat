/**
 * A live file's screen on its own server (ADR 0196): a made-up document, spreadsheet, deck or canvas the phone opens over
 * a socket, who else is in it, and what they change. A file that imports it follows `render.tsx`'s rules.
 */
import { afterEach } from "bun:test";
import {
  type ApiClient,
  type ArtifactDetail,
  closeAllLiveRooms,
  LIVE_SOCKET_PATH,
  type LiveKind,
} from "@agenteschat/client";
import type { FakeLiveServer } from "@agenteschat/client/live/testing";
import type { LiveMode, PeerState, PeerUser } from "@agenteschat/live";
import type { ReactNode } from "react";
import type * as Y from "yjs";
import { act } from "../../../packages/ui/node_modules/@testing-library/react";
import { fakeLiveOf } from "../../web/test/fake-api";
import { FakeSocket } from "../../web/test/fake-socket";
import { given, isOn, pans } from "./native";
import { type FakeState, leave, ORG_ID, settle, show } from "./render";

const { Platform } = await import("react-native");
const { SheetHostProvider } = await import("../src/features/shared/SheetHost");
const { RealtimeProvider } = await import("../src/providers/realtime");

/** The live server the phone's sockets reach now; the app's other sockets open on nobody. */
let server: FakeLiveServer | undefined;
globalThis.WebSocket = function PhoneSocket(url: string) {
  return server && url.includes(LIVE_SOCKET_PATH) ? server.socketFactory()(url) : new FakeSocket(url);
} as never;
afterEach(() => {
  leave();
  closeAllLiveRooms();
});

/**
 * The phone's clock. Real time passes on it, and a test may put it forward (`caughtUp`), so what the app holds back for
 * a while (the others' news, what a page does once it rests, a toast) comes in its order and at its moment without
 * anyone waiting for it.
 */
const clock = {
  sets: globalThis.setTimeout,
  clears: globalThis.clearTimeout,
  now: performance.now.bind(performance),
  date: Date.now,
  ahead: 0,
  waits: new Map<unknown, { due: number; runs: () => void }>(),
};
performance.now = () => clock.now() + clock.ahead;
Date.now = () => Math.floor(clock.date() + clock.ahead);
globalThis.setTimeout = ((run: (...given: unknown[]) => void, ms = 0, ...given: unknown[]) => {
  const runs = () => {
    clock.waits.delete(timer);
    run(...given);
  };
  const timer = clock.sets(runs, ms);
  clock.waits.set(timer, { due: performance.now() + ms, runs });
  return timer;
}) as never;
globalThis.clearTimeout = ((timer: never) => {
  clock.waits.delete(timer);
  clock.clears(timer);
}) as never;

/** The screen is drawn at the next turn, so nobody waits in real time for what comes after it. */
globalThis.requestAnimationFrame = (draws) => setTimeout(() => draws(performance.now())) as never;
globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);

let made = 0;
/** This long later: past what the app holds back so a burst of changes draws once (the peers' news, a frame). */
export async function caughtUp(ms = 160) {
  // What is on its way from the server is here first.
  await settle();
  const until = performance.now() + ms;
  for (;;) {
    const [timer, next] = [...clock.waits].reduce(
      (first, wait) => (first[1] && first[1].due <= wait[1].due ? first : wait),
      [null, null] as [unknown, { due: number; runs: () => void } | null],
    );
    if (!next || next.due > until) break;
    clock.ahead += Math.max(0, next.due - performance.now());
    clock.clears(timer as never);
    await act(async () => next.runs());
    await settle(1);
  }
  clock.ahead += Math.max(0, until - performance.now());
  await settle();
}

/** Every word the page draws while this goes on, also what is gone again by its end: a person would see it pass. */
export async function passing(run: () => Promise<unknown>): Promise<string> {
  const drawn: string[] = [];
  const hears = (changes: MutationRecord[]) => {
    for (const { addedNodes } of changes) for (const node of addedNodes) drawn.push(node.textContent ?? "");
  };
  const watches = new MutationObserver(hears);
  watches.observe(document.body, { childList: true, subtree: true });
  await run();
  await caughtUp();
  hears(watches.takeRecords());
  watches.disconnect();
  return drawn.join("\n");
}

type Pan = NonNullable<ReturnType<typeof pans.get>>[number];
/** How far along its way by `by` points a finger passes one of these limits: past 1, never. */
const passes = ([low, high] = [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY], by: number) =>
  by === 0 ? Number.POSITIVE_INFINITY : (by < 0 ? low : high) / by;
/**
 * How far along its way a finger that lands `from` there and goes `by` becomes this pan's, as each system decides it.
 * Null: it never does.
 */
function takes(pan: Pan, from: Finger, by: Finger): number | null {
  const { hitSlop: { left = 0, width = Number.POSITIVE_INFINITY } = {}, minDistance = Number.POSITIVE_INFINITY } = pan;
  if (!isOn(pan) || from.x < -left || from.x > width - left) return null;
  const starts = Math.min(minDistance / Math.hypot(by.x, by.y), passes(pan.activeOffsetY, by.y));
  return starts <= 1 && starts < passes(pan.failOffsetX, by.x) ? starts : null;
}
interface Finger {
  x: number;
  y: number;
}
interface Drags {
  rests?: number;
  speed?: Finger;
  /** What a test looks at while the finger is still down. */
  meanwhile?: () => unknown;
}
/**
 * A finger that lands `from` there on what a page moves by its own gestures, goes `by` in a straight line once one of
 * them takes it, rests this long (ms) and lifts, still at that `speed` as an iPhone tells it. Whether the page took it:
 * else it is the system's.
 */
export async function drag(
  on: Element,
  from: Finger,
  by: Finger,
  { rests = 0, speed = { x: 0, y: 0 }, meanwhile }: Drags = {},
) {
  const [taken, another] = (pans.get(on) ?? []).flatMap((pan) => {
    const starts = takes(pan, from, by);
    return starts === null ? [] : [{ pan, starts }];
  });
  if (!taken) return false;
  if (another) throw new Error("two of its pans take one finger, and it moves twice as far");
  const { pan, starts } = taken;
  const held = { x: from.x + by.x * starts, y: from.y + by.y * starts, numberOfPointers: 1, canceled: false };
  const at = { ...held, x: held.x + by.x, y: held.y + by.y };
  await act(async () => {
    pan.onBegin({ ...held, ...from });
    pan.onActivate?.(held);
    pan.onUpdate({ ...at, changeX: by.x, changeY: by.y });
    await new Promise((r) => setTimeout(r, rests));
  });
  await meanwhile?.();
  await act(async () => {
    pan.onDeactivate?.({ ...at, velocityX: speed.x, velocityY: speed.y });
    pan.onFinalize(at);
  });
  await settle();
  return true;
}

/**
 * What the page is as an iPhone's keyboard starts to go, by `ends`, before the screen is drawn again. The glass rides
 * down with it unless something on the page changes right then.
 */
export async function asKeysGo<T>(ends: () => Promise<unknown>, sees: () => T): Promise<T> {
  const { requestAnimationFrame: draws } = globalThis;
  const frames: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = (frame) => frames.push(frame);
  await ends();
  await caughtUp();
  const seen = sees();
  const goes = document.activeElement === document.body;
  globalThis.requestAnimationFrame = draws;
  await act(async () => frames.forEach(draws));
  await caughtUp();
  if (!goes) throw new Error("a field kept the keyboard");
  return seen;
}

/** The field the keyboard writes in, and what the app hears of it (`MarkedInput`, native.tsx). */
function inHand() {
  const el = document.activeElement;
  const hears = el && given.get(el);
  if (!(el instanceof HTMLTextAreaElement) || !hears) throw new Error("the keyboard writes in no words of the file");
  return { el, hears };
}
/**
 * The field's words from one place to another are these now, the caret after them. The phone tells the words and right
 * behind them, with the screen drawn in between and no frame, the caret as it was in the words it told.
 */
async function writes(text: string, from: number, to: number) {
  const { el, hears } = inHand();
  const at = from + text.length;
  const typed = el.value.slice(0, from) + text + el.value.slice(to);
  act(() => {
    el.value = typed;
    el.setSelectionRange(at, at);
    hears.onChangeText(typed);
  });
  await caretAt(el, at, at, typed);
}
/** The phone tells the caret, unless its field is gone by then. The iPhone says in which words. */
async function caretAt(el: HTMLTextAreaElement, start: number, end: number, text = el.value) {
  const nativeEvent = { selection: { start, end }, ...(Platform.OS === "ios" ? { text } : {}) };
  act(() => {
    if (el.isConnected) given.get(el)?.onSelectionChange({ nativeEvent });
  });
  await settle(1);
}
/** What the person does in the words of a file, as the phone tells it. */
export const hand = {
  /** Types over what is chosen, or at the caret. */
  async type(text: string) {
    const { selectionStart, selectionEnd } = inHand().el;
    await writes(text, selectionStart, selectionEnd);
  },
  /** Delete: what is chosen, or the letter before the caret. */
  async delete() {
    const { el, hears } = inHand();
    const { selectionStart, selectionEnd: to } = el;
    const from = selectionStart === to ? Math.max(0, to - 1) : selectionStart;
    act(() => hears.onKeyPress?.({ nativeEvent: { key: "Backspace" } }));
    if (from < to) await writes("", from, to);
    else await settle(1);
  },
  async return() {
    const { hears } = inHand();
    if (hears.submitBehavior !== "submit") return hand.type("\n");
    await act(async () => hears.onSubmitEditing({ nativeEvent: {} }));
    await settle(1);
  },
  /**
   * Moves the caret by a tap, or chooses from one place to another: the phone tells it as the finger lifts. On a busy one
   * something may go on in the `meantime`, before the app hears of it.
   */
  async choose(start: number, end = start, meantime?: () => Promise<void>) {
    const { el } = inHand();
    const text = el.value;
    act(() => el.setSelectionRange(start, end));
    await meantime?.();
    act(() => given.get(el)?.onTouchEnd?.({ nativeEvent: {} }));
    await caretAt(el, start, end, text);
  },
  /** As `choose`, with no finger on the field: by its keyboard, or the system's own menu. */
  async moves(start: number, end = start) {
    const { el } = inHand();
    act(() => el.setSelectionRange(start, end));
    await caretAt(el, start, end, el.value);
  },
  /** What the field in hand shows, "|" at its caret or around what is chosen. */
  get shown() {
    const { el } = inHand();
    const { value, selectionStart: from, selectionEnd: to } = el;
    return `${value.slice(0, from)}|${from === to ? "" : `${value.slice(from, to)}|`}${value.slice(to)}`;
  },
};

/**
 * A live file of `kind` open on the phone: `ui` draws it from its id. `init` fills it, `mode` is what this person may
 * do in it, `file` what the Drive knows of it.
 */
export async function openLive(
  kind: LiveKind,
  ui: (id: string) => ReactNode,
  {
    init,
    mode = "edit",
    file = {},
    state,
    server: answers,
    ...options
  }: {
    init?: (doc: Y.Doc) => void;
    mode?: LiveMode;
    file?: Partial<ArtifactDetail>;
    state?: FakeState;
    server?: (api: ApiClient, id: string) => void;
    params?: Record<string, string>;
    width?: number;
    height?: number;
  } = {},
) {
  const id = `${kind}-${++made}`;
  const ana = { type: "person" as const, id: "u-joao" };
  const drawn = await show(
    <RealtimeProvider>
      <SheetHostProvider>{ui(id)}</SheetHostProvider>
    </RealtimeProvider>,
    {
      ...options,
      ...(state ? { state } : {}),
      server: (api) => {
        server = fakeLiveOf.get(api)?.server;
        server?.addFile(id, { kind, mode, ...(init ? { init } : {}) });
        api.artifacts.get = async () =>
          ({
            id,
            kind,
            title: "December menu",
            version: 1,
            channelId: null,
            createdBy: ana,
            updatedBy: ana,
            createdAt: "2026-10-12T13:00:00.000Z",
            updatedAt: "2026-10-12T13:00:00.000Z",
            canEdit: mode === "edit",
            myAccess: mode,
            content: { kind },
            conversation: null,
            ...file,
          }) as never;
        answers?.(api, id);
      },
    },
  );
  if (!server) throw new Error("no live server");
  const at = server;
  await caughtUp();
  const clients = new Map<string, number>();
  return {
    ...drawn,
    id,
    org: ORG_ID,
    server: at,
    /** The file as the server holds it. */
    doc: () => at.file(id).doc,
    /** Someone else in the file, doing this; null: they left. */
    async here(user: PeerUser, state: Omit<PeerState, "user"> | null) {
      const who = `${user.kind}:${user.id}`;
      const client = clients.get(who) ?? 1000 + clients.size;
      clients.set(who, client);
      at.setPeer(id, client, state && { user, ...state });
      await caughtUp();
    },
  };
}
