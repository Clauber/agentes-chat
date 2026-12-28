/** A list that takes more rows as its end comes near: `more` gives them, `of` says which list it is. */
export interface Grows {
  of: string;
  more: () => void;
}

/** How far ahead of its end a list is asked for more, in screens of it. */
const NEAR_END = 1.5;

/** Whether the end of a list (`content` long, scrolled to `y` on a `screen` that tall) comes near. */
export function nearsEnd(y: number, screen: number, content: number): boolean {
  "worklet";
  return content > 0 && screen > 0 && content - y - screen < screen * NEAR_END;
}
