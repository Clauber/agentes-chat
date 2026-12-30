import { WALLPAPER_PAGE } from "@agenteschat/ui/sky/wallpaper";
import { type PointerEvent, type RefObject, useEffect, useRef } from "react";
import { fileToBase64 } from "@/components/ProfilePhoto";
import { objectUrls } from "@/lib/object-urls";

/** A photo goes up as a JPEG of at most this side and this size (what the server takes). */
export const PHOTO_SIDE = 1920;
export const PHOTO_BYTES = 2 * 1024 * 1024;

/** A photo being framed before it is used. */
export interface PhotoFrame {
  /** The picked file's own address in this page, or a saved photo's. */
  url: string;
  /** Its point of interest, 0 to 1, which the frame keeps in sight. */
  x: number;
  y: number;
  /** Its own size: how far a drag moves it. */
  w: number;
  h: number;
  img: HTMLImageElement | null;
}

/** An image to frame, from its middle; null when this browser can't show it. */
export function loadPhoto(url: string): Promise<PhotoFrame | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ url, x: 0.5, y: 0.5, w: img.naturalWidth, h: img.naturalHeight, img });
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** A picked file to frame; null when it is no picture this browser can show. `useFileUrl` ends its address. */
export async function openPhoto(file: File): Promise<PhotoFrame | null> {
  const url = file.type.startsWith("image/") ? objectUrls.create(file) : null;
  const frame = url && (await loadPhoto(url));
  if (url && !frame) objectUrls.revoke(url);
  return frame || null;
}

/** The file field behind a button that picks a photo (`ref`: its `click`). The same file can be picked again. */
export function PhotoInput({
  ref,
  label,
  onPick,
}: {
  ref: RefObject<HTMLInputElement | null>;
  label: string;
  onPick: (file: File | undefined) => void;
}) {
  return (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      className="ac-visually-hidden"
      tabIndex={-1}
      aria-label={label}
      onChange={(e) => {
        onPick(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );
}

/** A picked file's address lives as long as what shows it. */
export function useFileUrl(url: string | null | undefined) {
  useEffect(
    () => () => {
      if (url) objectUrls.revoke(url);
    },
    [url],
  );
}

/** A drag of (dx, dy) points from `from`: the point of interest moves the other way, as far as the cover reaches. */
function dragged<F extends PhotoFrame>(from: F, box: Element, dx: number, dy: number): F {
  if (from.w <= 0 || from.h <= 0) return from;
  const scale = Math.max(box.clientWidth / from.w, box.clientHeight / from.h);
  const overX = from.w * scale - box.clientWidth;
  const overY = from.h * scale - box.clientHeight;
  const unit = (v: number) => Math.min(1, Math.max(0, v));
  return {
    ...from,
    x: overX > 0.5 ? unit(from.x - dx / overX) : from.x,
    y: overY > 0.5 ? unit(from.y - dy / overY) : from.y,
  };
}

/** The handlers of the box a photo covers, for a person to drag it to the part that shows. Null: nothing to drag. */
export function useFrameDrag<F extends PhotoFrame>(frame: F | null, onChange: (frame: F) => void) {
  const drag = useRef<{ x: number; y: number; from: F } | null>(null);
  const end = () => {
    drag.current = null;
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (!frame) return;
      drag.current = { x: e.clientX, y: e.clientY, from: frame };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (d) onChange(dragged(d.from, e.currentTarget, e.clientX - d.x, e.clientY - d.y));
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}

/** The base64 to send for a photo: a JPEG of at most `PHOTO_SIDE` and `PHOTO_BYTES`, else the file as it is. */
export async function shrinkPhoto(file: File, img: HTMLImageElement | null) {
  try {
    const canvas = img && img.naturalWidth > 0 ? document.createElement("canvas") : null;
    const ctx = canvas?.getContext?.("2d");
    if (img && canvas && ctx && typeof canvas.toDataURL === "function") {
      const scale = Math.min(1, PHOTO_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      // A transparent picture on white, not on a JPEG's black.
      ctx.fillStyle = WALLPAPER_PAGE.light;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.76, 0.64, 0.5]) {
        const url = canvas.toDataURL("image/jpeg", quality);
        const data = url.slice(url.indexOf(",") + 1);
        if (url.startsWith("data:image/jpeg") && data && (data.length * 3) / 4 <= PHOTO_BYTES)
          return { imageBase64: data, contentType: "image/jpeg" };
      }
    }
  } catch {
    // No canvas here: the file goes as it is, and the server says when it can't take it.
  }
  return { imageBase64: await fileToBase64(file), contentType: file.type || "image/jpeg" };
}
