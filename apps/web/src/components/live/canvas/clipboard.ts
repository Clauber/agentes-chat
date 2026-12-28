import { richText } from "@agenteschat/live";
import { type CanvasClip, type ClipShape, union } from "@agenteschat/live/canvas";

/**
 * What copied shapes (`copyShapes`) travel as between canvases, browsers and other apps (ADR 0196 §2). Pictures belong
 * to their file (ADR 0196 §8): pasted into another canvas they are copied into it first (`assetsToCopy`, then
 * `withAssets`).
 */

/** The clipboard type our shapes travel under (besides HTML and plain text, for other apps and browsers). */
export const CLIP_TYPE = "application/x-agentes-canvas";
/** Where the same data hides in the HTML copy (browsers that drop custom types keep the HTML). */
const HTML_ATTR = "data-agentes-canvas";

/** The words of copied shapes, for apps that take plain text. */
export function clipText(clip: CanvasClip): string {
  const words: string[] = [];
  for (const s of clip.shapes) {
    const text = s.text ? richText(s.text).trim() : (s.name ?? s.label ?? s.gen?.prompt ?? s.alt ?? "").trim();
    if (text) words.push(text);
  }
  return words.join("\n\n");
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;"));

function toBase64Text(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromBase64Text(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** What a copy writes: our type, an HTML copy carrying the same data, and the words. */
export function clipPayload(clip: CanvasClip): { json: string; html: string; text: string } {
  const json = JSON.stringify(clip);
  const text = clipText(clip);
  const html = `<span ${HTML_ATTR}="${toBase64Text(json)}">${escapeHtml(text).replace(/\n/g, "<br>")}</span>`;
  return { json, html, text };
}

/** Our shapes in what was pasted (our type, or the HTML copy), or null. */
export function readClip(data: { json?: string | null; html?: string | null }): CanvasClip | null {
  const parse = (text: string): CanvasClip | null => {
    try {
      const value = JSON.parse(text) as Partial<CanvasClip>;
      if (value?.v !== 1 || typeof value.file !== "string" || !Array.isArray(value.shapes)) return null;
      const known = <T extends { id: string }>(list: readonly T[]) => list.filter((x) => x && typeof x.id === "string");
      const groups = Array.isArray(value.groups) ? known(value.groups) : [];
      return { v: 1, file: value.file, shapes: known(value.shapes), ...(groups.length ? { groups } : {}) };
    } catch {
      return null;
    }
  };
  if (data.json) {
    const clip = parse(data.json);
    if (clip) return clip;
  }
  const match = data.html ? new RegExp(`${HTML_ATTR}="([A-Za-z0-9+/=]+)"`).exec(data.html) : null;
  if (match?.[1]) {
    try {
      return parse(fromBase64Text(match[1]));
    } catch {
      return null;
    }
  }
  return null;
}

/** The pictures a paste into `fileId` has to copy in first (the clip came from another canvas). */
export function assetsToCopy(clip: CanvasClip, fileId: string): string[] {
  if (clip.file === fileId) return [];
  return [...new Set(clip.shapes.flatMap((s) => (s.type === "image" && s.asset ? [s.asset] : [])))];
}

/**
 * The clip with its pictures' ids swapped for their copies here (pictures that couldn't be copied are left out). An
 * agent's screen is a plain group here: its markup is the other canvas's too.
 */
export function withAssets(clip: CanvasClip, fileId: string, copies: ReadonlyMap<string, string>): CanvasClip {
  if (clip.file === fileId) return clip;
  const shapes: ClipShape[] = [];
  for (const s of clip.shapes) {
    if (s.type !== "image") {
      shapes.push(s);
      continue;
    }
    const asset = s.asset ? copies.get(s.asset) : undefined;
    if (!asset) continue;
    // Its references were the other canvas's pictures: they don't travel.
    const gen = s.gen ? { ...s.gen, from: undefined } : undefined;
    shapes.push({ ...s, asset, ...(gen ? { gen } : {}) });
  }
  const groups = clip.groups?.map(({ screen: _screen, ...group }) => group);
  return { v: 1, file: fileId, shapes, ...(groups ? { groups } : {}) };
}

/** The box around a clip's shapes. */
export function clipBounds(clip: CanvasClip) {
  return union(
    clip.shapes.flatMap((s) => {
      if (s.type === "arrow") {
        return s.ends
          ? [
              { x: s.ends.from.x, y: s.ends.from.y, w: 0, h: 0 },
              { x: s.ends.to.x, y: s.ends.to.y, w: 0, h: 0 },
            ]
          : [];
      }
      return [{ x: s.x, y: s.y, w: s.w, h: s.h }];
    }),
  );
}
