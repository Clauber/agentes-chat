import { createContext } from "react";

/**
 * True around a part of the page marked private (`data-private`, ADR 0341): a dialog opened from it is drawn elsewhere on
 * the page, so it takes the mark with it.
 */
export const PrivateContext = createContext(false);
