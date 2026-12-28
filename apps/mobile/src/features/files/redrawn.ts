import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import {
  LIBRARY_MAX_SIDE,
  UPLOAD_QUALITY,
  UPLOAD_TYPE,
  type UploadFormat,
  uploadName,
} from "../chat/attach/photo-file";
import type { LocalFile } from "./local-files";

/**
 * A photo of the phone's made again as one every browser draws: the original decoded no larger than `LIBRARY_MAX_SIDE`
 * (a 48 MP photo never whole in memory) and saved anew, which leaves its location behind.
 */
export async function redrawn(original: string, format: Exclude<UploadFormat, "gif">) {
  const context = ImageManipulator.manipulate(original, { maxWidth: LIBRARY_MAX_SIDE, maxHeight: LIBRARY_MAX_SIDE });
  try {
    const image = await context.renderAsync();
    try {
      return await image.saveAsync(
        format === "png" ? { format: SaveFormat.PNG } : { format: SaveFormat.JPEG, compress: UPLOAD_QUALITY },
      );
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

/** The pictures every browser draws. */
const DRAWN = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/**
 * A photo the system's picker answered, as one every browser draws. On an iPhone the picker hands the library's own kind
 * (HEIC) over as it is, whatever quality it is asked for: that one is made again as a JPEG.
 */
export async function drawable(photo: LocalFile): Promise<LocalFile> {
  if (DRAWN.has(photo.type)) return photo;
  const { uri } = await redrawn(photo.uri, "jpeg");
  return { uri, name: uploadName(photo.name, "jpeg"), type: UPLOAD_TYPE.jpeg };
}
