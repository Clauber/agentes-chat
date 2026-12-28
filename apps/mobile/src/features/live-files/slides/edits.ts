import type { LiveAsset } from "@agenteschat/client";
import { LIVE_LIMITS, LiveEditError, LOCAL, TIDY } from "@agenteschat/live";
import { editParagraphTexts } from "@agenteschat/live/rich";
import {
  addElement,
  deleteElements,
  type ElementView,
  elementTextFragment,
  readSlide,
  SLIDE_H,
  SLIDE_W,
  slideIdsOf,
  slideNotes,
  updateElement,
} from "@agenteschat/live/slides";
import type * as Y from "yjs";
import { editorText, paragraphTexts, richEmpty } from "./logic";

/**
 * What a person writes and puts on a slide from the phone (ADR 0196 §9), as edits of the file: its boxes' words, its
 * notes, a photo. One the file refuses throws its `LiveEditError` and changes nothing. Pure of any screen: the slide's
 * page runs them and the tests read what the file holds after.
 */

const partIn = (doc: Y.Doc, slide: string, el: string): ElementView | null =>
  readSlide(doc, slide)?.elements.find(({ id }) => id === el) ?? null;

/** A box's words as a field has them, one paragraph a line. Null once the box is gone. */
export function boxWords(doc: Y.Doc, slide: string, el: string): string | null {
  const box = partIn(doc, slide, el);
  return box ? editorText(box.text) : null;
}

/** A field's words into their box: only the paragraphs that changed are, each keeping its look. */
export function writeBox(doc: Y.Doc, slide: string, el: string, words: string): void {
  const { textChars } = LIVE_LIMITS.slides;
  if (words.length > textChars) throw new LiveEditError("too_large", `A box's text is over ${textChars}`);
  const paragraphs = paragraphTexts(words);
  const text = elementTextFragment(doc, slide, el);
  if (text) editParagraphTexts(text, paragraphs, LOCAL);
  // A shape nobody labelled yet: its words start here.
  else updateElement(doc, slide, el, { text: paragraphs.map((p) => ({ runs: p ? [{ text: p }] : [] })) }, LOCAL);
}

/** A text box made and then left with nothing in it isn't kept, and its going isn't something to undo. */
export function takeBackBox(doc: Y.Doc, slide: string, el: string): void {
  const box = partIn(doc, slide, el);
  if (box && richEmpty(box.text)) deleteElements(doc, slide, [el], TIDY);
}

/** A slide's notes, null once the slide is gone. */
export const notesOf = (doc: Y.Doc, slide: string): string | null =>
  slideIdsOf(doc).includes(slide) ? (slideNotes(doc, slide)?.toString() ?? "") : null;

/**
 * A photo onto a slide: in the picture it was picked for, else in its first empty one, else as a new picture in its
 * middle, whole. The slide is read as it is by now: the photo took a while to go up.
 */
export function placePhoto(
  doc: Y.Doc,
  slide: string,
  photo: Pick<LiveAsset, "id" | "width" | "height">,
  into?: string | undefined,
): void {
  const pictures = readSlide(doc, slide)?.elements.filter(({ type }) => type === "image") ?? [];
  const place = pictures.find(({ id }) => id === into) ?? pictures.find(({ asset }) => !asset);
  if (place) updateElement(doc, slide, place.id, { asset: photo.id }, LOCAL);
  else addElement(doc, slide, { type: "image", asset: photo.id, box: boxFor(photo), fit: "cover" }, LOCAL);
}

/** As large as the middle of a slide holds a picture of these proportions. */
function boxFor({ width, height }: Pick<LiveAsset, "width" | "height">) {
  const ratio = width && height ? width / height : 4 / 3;
  const w = Math.min(SLIDE_W * 0.6, SLIDE_H * 0.7 * ratio);
  const h = w / ratio;
  return { x: (SLIDE_W - w) / 2, y: (SLIDE_H - h) / 2, w, h };
}
