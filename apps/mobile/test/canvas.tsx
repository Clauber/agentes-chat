/**
 * A canvas on the phone (ADR 0196 §9, ADR 0339), drawn on a live server with the other people and agents in it, for the
 * tests that put a finger on it. What is on it goes by names (`canvas-made.ts`), and a finger by the place on the screen
 * the camera has it at. A file that imports it follows `render.tsx`'s rules.
 */
import type { PeerState } from "@agenteschat/live";
import { boundsOf, type CanvasView, canvasReader } from "@agenteschat/live/canvas";
import * as Y from "yjs";
import { act, fireEvent } from "../../../packages/ui/node_modules/@testing-library/react";
import { canvasOf, type Things } from "./canvas-made";
import "./library";
import { drag, openLive } from "./live";
import { animate, hear, isOn, longPresses, pans, pinches, styleOf, taps, tell } from "./native";
import { settle } from "./render";

const { NavigationContext } = await import("expo-router/react-navigation");
const { CanvasScreen } = await import("../src/features/live-files/canvas/CanvasScreen");

/** The stack the page slides in on, which tells once it is there: until then only its bones are drawn. */
const stack = { addListener: (event: string, run: () => void) => hear(event, run).remove };

/** A canvas with these things open on the phone. `groups`: what of them holds together. */
export async function openCanvas(
  things: Things = {},
  { groups, ...options }: { groups?: Record<string, string[]> } & Parameters<typeof openLive>[2] = {},
) {
  const { doc, idOf, names } = canvasOf(things, groups);
  const update = Y.encodeStateAsUpdate(doc);
  const page = await openLive(
    "canvas",
    (id) => (
      <NavigationContext value={stack as never}>
        <CanvasScreen id={id} />
      </NavigationContext>
    ),
    { init: (own) => Y.applyUpdate(own, update), ...options },
  );
  await act(async () => tell("transitionEnd"));
  // The first frame, from which what moves is told.
  await act(async () => animate());
  await settle();
  return {
    ...page,
    idOf,
    names,
    /** What is on it by now, as the server holds it. */
    now(): CanvasView {
      const reader = canvasReader(page.doc());
      const view = reader.read();
      reader.stop();
      return view;
    },
  };
}
export type Canvas = Awaited<ReturnType<typeof openCanvas>>;

export interface Pt {
  x: number;
  y: number;
}
/** A place on it: the middle of the thing with that name, or one in the world. */
type At = string | Pt;

/** The plane, which takes the fingers by gestures of its own. */
function plane() {
  const el = [...document.querySelectorAll("[data-gesture]")].find((one) => pinches.get(one)?.length);
  if (!el) throw new Error("no plane to touch");
  return el;
}

/** Where one looks, as the world is drawn: its place on the screen and its zoom. */
export function camera(): { x: number; y: number; s: number } {
  for (const part of plane().querySelectorAll("*")) {
    const { transform = [] } = styleOf(part);
    const [across, down, size] = transform;
    if (transform.length === 4 && "scaleX" in size) return { x: across.translateX, y: down.translateY, s: size.scaleX };
  }
  throw new Error("no world is drawn");
}

/** The box of a thing by now, in the world. */
export function boxOf(page: Canvas, name: string) {
  const box = boundsOf([page.idOf(name)], page.now().byId);
  if (!box) throw new Error(`${name} isn't on the canvas`);
  return box;
}
const worldOf = (page: Canvas, at: At): Pt => {
  if (typeof at !== "string") return at;
  const { x, y, w, h } = boxOf(page, at);
  return { x: x + w / 2, y: y + h / 2 };
};
/** Where a place of the canvas stands on the screen. */
export function onScreen(page: Canvas, at: At): Pt {
  const { x, y, s } = camera();
  const there = worldOf(page, at);
  return { x: there.x * s + x, y: there.y * s + y };
}

/** What a finger does there: each of the plane's gestures hears of it, as on the phone. */
async function finger(page: Canvas, on: At, how: "tap" | "hold") {
  const el = plane();
  const at = { ...onScreen(page, on), numberOfPointers: 1, canceled: false };
  const [pan] = pans.get(el) ?? [];
  const [rest] = longPresses.get(el) ?? [];
  await act(async () => {
    fireEvent.touchStart(el);
    pan?.onBegin(at);
    if (how === "tap") taps.get(el)?.[0]?.onDeactivate(at);
    else if (rest && isOn(rest)) rest.onActivate(at);
    pan?.onFinalize(at);
  });
  await settle();
}
export const tap = (page: Canvas, on: At) => finger(page, on, "tap");
/** Its menu opens. */
export const hold = (page: Canvas, on: At) => finger(page, on, "hold");
/** A finger that lands on one place and lifts from another. Whether the page took it: else it is the system's. */
export async function slide(page: Canvas, from: At, by: Pt, how?: Parameters<typeof drag>[3]) {
  const { s } = camera();
  const took = await drag(plane(), onScreen(page, from), { x: by.x * s, y: by.y * s }, how);
  await act(async () => animate());
  return took;
}
/** A finger that goes through these places, with the tool in its hand. */
export async function draw(page: Canvas, ...places: At[]) {
  const [pan] = pans.get(plane()) ?? [];
  const [first, ...others] = places.map((at) => ({ ...onScreen(page, at), numberOfPointers: 1, canceled: false }));
  const last = others.at(-1);
  if (!pan || !first || !last) throw new Error("a line goes from one place to another");
  await act(async () => {
    pan.onBegin(first);
    pan.onActivate(first);
    for (const at of others) pan.onUpdate({ ...at, changeX: 0, changeY: 0 });
    pan.onDeactivate({ ...last, velocityX: 0, velocityY: 0 });
    pan.onFinalize(last);
  });
  await settle();
}
/** Two fingers that part or meet about a place of the screen. */
export async function pinch(by: number, about: Pt) {
  const [pan] = pans.get(plane()) ?? [];
  const [fingers] = pinches.get(plane()) ?? [];
  const at = { ...about, numberOfPointers: 1, canceled: false };
  const e = { scale: by, focalX: about.x, focalY: about.y };
  await act(async () => {
    pan?.onBegin(at);
    fingers?.onActivate(e);
    fingers?.onUpdate(e);
    fingers?.onFinalize(e);
    pan?.onFinalize(at);
    animate();
  });
  await settle();
}

/** Someone else changes the canvas. */
export const change = (page: Canvas, how: (doc: Y.Doc) => void) =>
  act(async () => {
    page.server.edit(page.id, how);
    await page.server.settle();
  });
/** What the phone says of where I am, as the others in the file hear it. */
export const me = (page: Canvas) =>
  [...page.server.file(page.id).peers.values()]
    .map(({ state }) => state as PeerState | null)
    .find((state) => state?.user.id === "u-walter");
export const JOAO = { kind: "person", id: "u-joao" } as const;
