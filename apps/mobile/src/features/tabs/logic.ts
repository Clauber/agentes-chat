import type { OS } from "../../ui/type-scale";

/** The tabs whose title is drawn with the sky behind it: Conversas, and the places on `PlaceScreen`. */
const DRAWN: ReadonlySet<string> = new Set(["(chats)", "drive", "agents", "activity"]);

/**
 * Whether a tab's list keeps its own room under the bar: where its title is drawn (`LargeTitleScreen`'s `drawnTitle`).
 * On iOS the tabs' library hands the insets of a tab's first list to the system, which counted the bar's height again:
 * the list rested a whole bar too low, as if held pulled down. On Android the same word is about its own bar.
 */
export function keepsOwnInsets(os: OS, tab: string): boolean {
  return os === "ios" && DRAWN.has(tab);
}
