import { mock } from "bun:test";
import { disk } from "./disk";

/**
 * The phone's photo library: the person picks these when the app asks for one, or leaves it. A `.heic` is an iPhone's.
 * `fails`: the system can't hand them over (one kept in the cloud, with no connection).
 */
export const library: { picks: string[]; fails?: boolean } = { picks: [] };
const picker = await import("expo-image-picker");
mock.module("expo-image-picker", () => ({
  ...picker,
  launchImageLibraryAsync: async () => {
    if (library.fails) throw new Error("the image can't be read");
    return {
      canceled: library.picks.length === 0,
      assets: library.picks.map((name) => {
        const uri = `file:///library/${name}`;
        disk.set(uri, new Uint8Array(8));
        return { uri, fileName: name, mimeType: name.endsWith(".heic") ? "image/heic" : "image/jpeg" };
      }),
    };
  },
}));
// A photo made again is a file of its own beside the one it was made from.
mock.module("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg", PNG: "png" },
  ImageManipulator: {
    manipulate: (from: string) => ({
      renderAsync: async () => ({
        saveAsync: async ({ format }: { format: string }) => {
          const uri = `${from}.${format}`;
          disk.set(uri, new Uint8Array(4));
          return { uri, width: 400, height: 300 };
        },
        release: () => {},
      }),
      release: () => {},
    }),
  },
}));
