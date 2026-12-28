import { catalogFont, type FontRef, nearestWeight } from "@agenteschat/live";
import type { TextLook } from "@agenteschat/live/slides";

/** A family at a weight and slant, as words ask for it. */
export interface NativeFace {
  ref: FontRef | undefined;
  weight: number;
  italic: boolean;
}

/** The registered name of a catalog face, or null for a ref the phone doesn't load (a file's own font). */
export function faceName(face: NativeFace): { id: string; key: string; name: string } | null {
  const font = face.ref ? catalogFont(face.ref) : undefined;
  if (!font) return null;
  const weight = nearestWeight(font, face.weight);
  const key = `${weight}${face.italic && font.italic ? "i" : ""}`;
  return { id: font.id, key, name: `lf-${font.id}-${key}` };
}

export type Lettering = Pick<TextLook, "fontRef" | "weight">;

/** The faces of words that look like this, each once. A word with a look of its own in them isn't asked about. */
export function facesOf(looks: readonly Lettering[]): NativeFace[] {
  const faces = new Map<string, NativeFace>();
  for (const { fontRef: ref, weight } of looks) faces.set(`${ref} ${weight}`, { ref, weight, italic: false });
  return [...faces.values()];
}
