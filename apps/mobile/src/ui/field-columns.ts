import { Platform } from "react-native";

const ANDROID = Platform.OS === "android";

/** The capsule's one-line height: iOS's round buttons 8 inside it, on Android Material's 40dp icon buttons 6 inside it. */
export const FIELD = 52;

/**
 * The round buttons in the capsule (the "+", the stickers, send, stop, the mic): 36 on iOS; on Android Material's icon
 * button, a 40dp container (IconButtonSmallTokens).
 */
export const SEND = ANDROID ? 40 : 36;

/**
 * Space around the round buttons inside the capsule: they sit centered on the first line. It is also the slop that
 * takes a button to the capsule's height under the finger, up to its own edges.
 */
export const INSET = (FIELD - SEND) / 2;

/** Between the capsule's parts: the "+", the words, the stickers and the button at its end. */
export const FIELD_GAP = 8;

/** Where the words start in a capsule with no "+", from its edge. */
export const WORDS_IN = 16;

/**
 * The capsule's columns, for what lines up with it over the field (the working line, `WorkingLine`) or inside it
 * (`ComposerNote`): its inset, the round buttons' size (the "+" at its start, the filled circle at its end) and the gap
 * before the words. The words start at `inset + button + gap` from the capsule's edge; the last button ends `inset`
 * from the other.
 */
export const FIELD_COLUMNS = { inset: INSET, button: SEND, gap: FIELD_GAP } as const;
