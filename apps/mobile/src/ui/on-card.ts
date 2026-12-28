import { createContext } from "react";

/**
 * Whether what is drawn stands in a soft card of a screen's paper (`Paper`, ADR 0339): a button or a field there is a
 * plate on the card (`lift`), where on the paper itself it is one soft step off it.
 */
export const OnCard = createContext(false);
