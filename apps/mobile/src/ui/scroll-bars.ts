import { Platform } from "react-native";

/**
 * Whether a page shows its scroll bar. Android wakes it as a page opens and again each time what is on it grows: a gray
 * line down the edge of a page nobody moved, over its sky. iOS shows one only under a finger.
 */
export const SCROLL_BARS = Platform.OS === "ios";
