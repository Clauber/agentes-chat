import type { LiveAsset } from "@agenteschat/client";
import { LIVE_LIMITS, LiveEditError, LOCAL, TIDY } from "@agenteschat/live";
import type { PeerUser } from "@agenteschat/live/awareness";
import {
  type ArrowEnd,
  type ArrowRoute,
  addShape,
  arrange,
  type Box,
  type CanvasShapeKind,
  copyShapes,
  cropFrom,
  cropWindow,
  defaultSize,
  deleteShapes,
  fullImageBox,
  type ImageCrop,
  moveShapes,
  type NewShape,
  pasteClip,
  readShapeById,
  resizeShape,
  type ShapeView,
  settleShapes,
  shapesMapOf,
  shapeTextFragment,
  updateShape,
} from "@agenteschat/live/canvas";
import { editParagraphTexts, richText } from "@agenteschat/live/rich";
import type * as Y from "yjs";
import { editorText, paragraphTexts } from "../slides/logic";
import { painted, type Writes } from "./acts";
import { TEXT_WORDS } from "./board";
import { type Pt, sizedAs, type WBox } from "./camera";
import { WHOLE } from "./cropping";
import { isInk, type PenStyle, pictureSize, placeNear, strokeOf, strokeShape, thinPoints } from "./logic";

/*
 * What a person puts on a canvas from the phone, writes in it and does to what is there (ADR 0196 §9, ADR 0339), as
 * edits of the file, each of them one step to undo. One the file refuses throws its `LiveEditError` and changes nothing.
 * Pure of any screen: the canvas's page runs them and the tests read what the file holds after.
 */

/** Who puts it there, as the file keeps it. */
type Me = PeerUser | null;

/** New things, all of them or none, each in the section that is under its middle. Their ids. */
function put(doc: Y.Doc, things: readonly NewShape[], me: Me): string[] {
  const { shapes: most } = LIVE_LIMITS.canvas;
  if (shapesMapOf(doc).size + things.length > most)
    throw new LiveEditError("too_many", `A canvas holds at most ${most} shapes`);
  return doc.transact(() => {
    const made = things.map((thing) => addShape(doc, me ? { ...thing, by: me } : thing, LOCAL));
    settleShapes(doc, made, LOCAL);
    return made;
  }, LOCAL);
}
const putOne = (doc: Y.Doc, thing: NewShape, me: Me): string => put(doc, [thing], me)[0] as string;

/** Where something new goes: its middle right there, or in the free room nearest to there. */
export type Spot = { at: Pt } | { near: Pt };

function boxAt(doc: Y.Doc, spot: Spot, { w, h }: { w: number; h: number }): Box {
  const { x, y } = "at" in spot ? spot.at : spot.near;
  const right = { x: x - w / 2, y: y - h / 2, w, h };
  return "at" in spot ? right : (placeNear(doc, spot.near, [{ w, h }])[0] ?? right);
}

/** A new note, and the words that stand by themselves, one line tall until there are more of them. */
const WORDS = {
  note: defaultSize("note"),
  text: { w: defaultSize("text").w, h: Math.ceil(TEXT_WORDS.size * TEXT_WORDS.line) },
};

export const addWords = (doc: Y.Doc, type: "note" | "text", spot: Spot, me: Me): string =>
  putOne(doc, { type, ...boxAt(doc, spot, WORDS[type]) }, me);

/** A form, or a line: the forms' last. */
export type Form = CanvasShapeKind | "line";
export const FORMS: readonly Form[] = ["rect", "ellipse", "diamond", "triangle", "star", "line"];

const LINE = { w: 240, h: 24 };
const FORM = { w: 200, h: 200 };
const RECT = { w: 240, h: 160 };

export function addForm(doc: Y.Doc, form: Form, near: Pt, me: Me): string {
  if (form !== "line")
    return putOne(doc, { type: "shape", kind: form, ...boxAt(doc, { near }, form === "rect" ? RECT : FORM) }, me);
  const { x, y, w, h } = boxAt(doc, { near }, LINE);
  const middle = y + h / 2;
  const ends = { from: { x, y: middle }, to: { x: x + w, y: middle }, heads: { start: "none", end: "none" } } as const;
  return putOne(doc, { type: "arrow", ...ends }, me);
}

/** Photos side by side, none larger than a new picture is. */
export function addPhotos(
  doc: Y.Doc,
  photos: readonly Pick<LiveAsset, "id" | "width" | "height">[],
  near: Pt,
  me: Me,
): string[] {
  const boxes = placeNear(
    doc,
    near,
    photos.map(({ width, height }) => pictureSize(width, height)),
  );
  const things = photos.flatMap<NewShape>(({ id, width, height }, i) => {
    const box = boxes[i];
    return box ? [{ type: "image", asset: id, nw: width ?? box.w, nh: height ?? box.h, ...box }] : [];
  });
  return put(doc, things, me);
}

/** What a finger drew with the pen (world x, y pairs) at that zoom, by as few points as draw it. Null: it is nothing. */
export function addStroke(doc: Y.Doc, points: readonly number[], zoom: number, pen: PenStyle, me: Me): string | null {
  const stroke = strokeShape(thinPoints(points, 1 / zoom));
  return stroke && putOne(doc, { type: "draw", ...stroke, ...strokeOf(pen) }, me);
}

/** An arrow in the pen's ink: black is what an arrow comes with, light on a dark canvas. */
export const addArrow = (
  doc: Y.Doc,
  from: ArrowEnd,
  to: ArrowEnd,
  { route, ink }: { route: ArrowRoute; ink: string },
  me: Me,
): string =>
  putOne(
    doc,
    { type: "arrow", from, to, ...(route === "straight" ? {} : { route }), ...(isInk(ink) ? {} : { stroke: ink }) },
    me,
  );

// ── What is there already ─────────────────────────────────────────────────────────────────────────────────────────

/** Things let go of, that far from where they were: they are in the section they were dropped on, or in none. */
export const dropThings = (doc: Y.Doc, ids: readonly string[], { x, y }: Pt): void =>
  doc.transact(() => {
    moveShapes(doc, ids, x, y, LOCAL);
    settleShapes(doc, ids, LOCAL);
  }, LOCAL);

export const stretchThing = (doc: Y.Doc, id: string, box: WBox): void => resizeShape(doc, id, box, LOCAL);

/** How far from what it is a copy of a copy stands, down and to the right. */
const BESIDE = 24;

/** Copies of them, with all that is in a section among them. What to choose of what came. */
export function duplicateThings(doc: Y.Doc, fileId: string, ids: readonly string[], me: Me): string[] {
  const clip = copyShapes(doc, fileId, ids);
  return clip ? pasteClip(doc, clip, BESIDE, BESIDE, LOCAL, me ?? undefined) : [];
}

export const deleteThings = (doc: Y.Doc, ids: readonly string[]): void => deleteShapes(doc, ids, LOCAL);

export const stackThings = (doc: Y.Doc, ids: readonly string[], how: "front" | "back"): void =>
  arrange(doc, ids, how, LOCAL);

/** The colour of a paper, a fill or a line for each of them; null, the one they come with. */
export const paintThings = (doc: Y.Doc, things: readonly ShapeView[], tone: string | null): void =>
  doc.transact(() => {
    for (const thing of things) updateShape(doc, thing.id, painted(thing, tone), LOCAL);
  }, LOCAL);

export const unlockThings = (doc: Y.Doc, ids: readonly string[]): void =>
  doc.transact(() => {
    for (const id of ids) updateShape(doc, id, { locked: null }, LOCAL);
  }, LOCAL);

/** Shows that part of the whole picture (shares of it), each thing in it staying where it is. The same part is no edit. */
export function cropThing(doc: Y.Doc, id: string, part: ImageCrop): void {
  const picture = readShapeById(doc, id, { text: false });
  if (!picture) throw new LiveEditError("not_found", `No shape ${id}`);
  const { x, y, w, h } = picture.crop ?? WHOLE;
  if (part.x === x && part.y === y && part.w === w && part.h === h) return;
  const full = fullImageBox(picture);
  const { box, crop } = cropFrom(cropWindow(full, part), full);
  updateShape(doc, id, { ...box, crop }, LOCAL);
}

// ── Its words ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** What one writes of which thing. */
export interface Written {
  id: string;
  as: Writes;
}

/** What it says as a field has it, one paragraph a line. Null once the thing is gone. */
export function wordsNow(doc: Y.Doc, { id, as }: Written): string | null {
  const shape = readShapeById(doc, id);
  if (!shape) return null;
  return as === "write" ? editorText(shape.text) : (shape[as] ?? "");
}

/** A field's words into it: only the paragraphs that changed are, each keeping its look. */
export function writeWords(doc: Y.Doc, { id, as }: Written, words: string): void {
  if (as !== "write") {
    updateShape(doc, id, { [as]: words || null }, LOCAL);
    return;
  }
  const { textChars } = LIVE_LIMITS.canvas;
  if (words.length > textChars) throw new LiveEditError("too_large", `The text is over ${textChars} characters`);
  const paragraphs = paragraphTexts(words);
  const text = shapeTextFragment(doc, id);
  if (text) editParagraphTexts(text, paragraphs, LOCAL);
  else updateShape(doc, id, { text: paragraphs.map((p) => ({ runs: p ? [{ text: p }] : [] })) }, LOCAL);
}

const isBlank = ({ text }: ShapeView) => !richText(text ?? []).trim();

/** The least a text is tall. */
const LEAST_TEXT = 24;

/** What has room for its words: a text is as tall as they are, a note at least as tall. */
export const holdsAll = ({ type, src }: Pick<ShapeView, "type" | "src">): boolean =>
  (type === "text" || type === "note") && !src;

/**
 * That room, once its words come out `height` tall. It isn't something to undo: the words are. What an agent laid out on
 * a screen of its own keeps the place it has there.
 */
export function fitWords(doc: Y.Doc, id: string, height: number): void {
  const shape = readShapeById(doc, id);
  if (!shape || !holdsAll(shape) || isBlank(shape)) return;
  const { type, w, rot } = shape;
  const h = Math.max(type === "note" ? shape.h : LEAST_TEXT, Math.ceil(height));
  if (Math.abs(h - shape.h) > 1) updateShape(doc, id, rot ? sizedAs(shape, rot, w, h) : { h }, TIDY);
}

/**
 * A text with nothing in it is nothing on a canvas: one doesn't stay as the writing ends. `made`: it was made for that
 * writing, so there is nothing to bring back.
 */
export function takeBackText(doc: Y.Doc, id: string, made: boolean): void {
  const shape = readShapeById(doc, id);
  if (shape?.type === "text" && isBlank(shape)) deleteShapes(doc, [id], made ? TIDY : LOCAL);
}
