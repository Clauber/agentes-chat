/** What every model takes as it is. A larger picture is made smaller on its way to one, and its points are others then. */
const MOST = { edge: 1_568, pixels: 1_150_000 };

/** The picture of a window of this size, in pixels: one for each of the window's own, or fewer. `ratio`: the screen's. */
export function pictureOf(width: number, height: number, ratio: number) {
  const most = Math.min(MOST.edge / Math.max(width, height), Math.sqrt(MOST.pixels / (width * height)));
  const scale = Math.min(1, ratio, most);
  return { scale, width: Math.floor(width * scale), height: Math.floor(height * scale), smaller: scale < ratio };
}

/** The same JPEG at this size, both in base64. */
export async function resized(jpeg: string, width: number, height: number): Promise<string> {
  const bytes = Uint8Array.from(atob(jpeg), (letter) => letter.charCodeAt(0));
  const size = { resizeWidth: width, resizeHeight: height, resizeQuality: "high" } as const;
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }), size);
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  const made = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.75 });
  const letters = Array.from(new Uint8Array(await made.arrayBuffer()), (byte) => String.fromCharCode(byte));
  return btoa(letters.join(""));
}
