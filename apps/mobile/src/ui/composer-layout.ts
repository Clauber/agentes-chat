/** Measure at the inline width even after the buttons move down, or a soft wrap can undo itself. */
export function composerLayout(
  text: string,
  wraps: boolean,
  plus: boolean,
  inset: number,
  button: number,
  gap: number,
) {
  const end = inset + button + gap;
  return {
    stacked: text.trim().length > 0 && (wraps || text.includes("\n")),
    left: plus ? end : 16,
    right: end,
  };
}

/**
 * How wide each whole hint is on one line, by the text size and its words, and the room an empty field last had for its
 * words in an area of a width: remembered, so a conversation opened again starts with the right hint. Apart from each
 * other, as the room is another once the iPhone Duo is turned or its list called (ADR 0212).
 */
const hintWidths = new Map<string, number>();
const hintRooms = new Map<number, number>();
const sized = (hint: string, scale: number) => `${scale} ${hint}`;

export const noteHint = (hint: string, scale: number, width: number) => void hintWidths.set(sized(hint, scale), width);
export const noteHintRoom = (area: number, room: number) => void hintRooms.set(area, room);
export const hintRoomIn = (area: number) => hintRooms.get(area);
/** Whether the whole hint is still to be laid out once at this text size. */
export const hintUnseen = (hint: string, scale: number) => !hintWidths.has(sized(hint, scale));

/** Whether the whole hint fits the one line of a field with this room; undefined while either is still to be seen. */
export function hintFits(hint: string, scale: number, room: number | undefined): boolean | undefined {
  const width = hintWidths.get(sized(hint, scale));
  // Half a point under what a line breaks at, for how each system rounds.
  return width === undefined || room === undefined ? undefined : width <= room + 0.5;
}

/**
 * The empty field's words: whole where they are known to fit, else the short ones, also while nobody knows yet. So the
 * first look at a conversation says "Mensagem" and then goes on, and a long name is never shown cut and then taken away.
 */
export const hintWords = (hint: string, short: string | null, o: { large: boolean; fits: boolean | undefined }) =>
  short !== null && (o.large || !o.fits) ? short : hint;

/**
 * A held take can use the faded rows over the field's words (`tray`: a quote, its files) for its hints. Leave the last
 * line to the mic and waveform.
 */
export function recordingHintInset(
  fieldHeight: number,
  { glass, holding, tray }: { glass: boolean; holding: boolean; tray: boolean },
) {
  return glass && holding && tray ? { bottom: fieldHeight } : null;
}
