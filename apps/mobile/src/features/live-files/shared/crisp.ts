import { PixelRatio } from "react-native";

const px = 1 / PixelRatio.get();

/** On whole device pixels: a line is never blurred over two, a fill meets its neighbour, words are sharp. */
export const crisp = (v: number) => {
  "worklet";
  return Math.round(v / px) * px;
};

/** The thinnest line a screen draws whole. */
export const HAIR = px;
