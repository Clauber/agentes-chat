import { describe, expect, test } from "bun:test";
import { DEFAULT_PHOTO_DIM } from "@agenteschat/client/lib/wallpaper";
import { given, pans } from "../native";
import { asked, phone, press, pressable, seedState, show, tell } from "../render";

const { WallpaperPhotoPage } = await import("../../src/features/me/WallpaperPhotoPage");
const { pickedWallpaperPhoto, setPickedWallpaperPhoto } = await import("../../src/features/chat/wallpaper-photo");

type Target = NonNullable<ReturnType<typeof pickedWallpaperPhoto>>["target"];

/** The page with a photo of 1200 by 800 on it, over a screen of 400 by 800: it runs 800 past its sides, 0 up and down. */
async function open(target: Target) {
  const state = seedState();
  setPickedWallpaperPhoto({
    image: { width: () => 1200, height: () => 800 } as never,
    base64: "AAAA",
    contentType: "image/jpeg",
    target,
  });
  await show(<WallpaperPhotoPage />, { state });
  // The photo's own pan, which starts clear of the screen's left edge; the dim's slider has another.
  const part = [...document.querySelectorAll("[data-gesture]")].find((el) =>
    pans.get(el)?.some((pan) => pan.hitSlop?.left === -24),
  );
  const view = [...(part?.querySelectorAll("*") ?? [])].find((el) => given.get(el)?.onLayout);
  await tell(() => given.get(view as Element)?.onLayout({ nativeEvent: { layout: { width: 400, height: 800 } } }));
  return {
    state,
    /** A finger down, halfway, there, and up. */
    drag: (x: number, y: number) =>
      tell(() => {
        const [pan] = pans.get(part as Element) ?? [];
        pan?.onActivate({});
        pan?.onUpdate({ translationX: x / 2, translationY: y / 2 });
        pan?.onUpdate({ translationX: x, translationY: y });
      }),
  };
}

const PHOTO = { kind: "photo", url: "/api/app/wallpapers/me/0123456789abcdef.jpg", dim: DEFAULT_PHOTO_DIM };

describe("a photo as the background", () => {
  test("is saved for every conversation with the part that shows after each drag", async () => {
    const { state, drag } = await open({ all: true });
    // Each drag goes on from where the one before left it: 200 then 40 back, of 800. Up and down it has no room.
    await drag(200, 90);
    await drag(-40, 0);
    await press("Use this photo");
    expect(asked(state, "orgs.uploadWallpaperPhoto").map((call) => call.at(-1))).toEqual(["image/jpeg"]);
    expect(asked(state, "orgs.setChatPrefs").map((call) => call.at(-1))).toEqual([
      { wallpaper: { ...PHOTO, x: 0.3, y: 0.5 } },
    ]);
    expect(asked(state, "orgs.setConversationWallpaper")).toEqual([]);
    expect(phone.back).toBe(1);
  });

  test("picked in one conversation is saved for that one alone, its middle when nobody drags it", async () => {
    const { state } = await open({ channelId: "c-general" });
    await press("Use this photo");
    expect(asked(state, "orgs.setConversationWallpaper").map((call) => call.slice(-2))).toEqual([
      ["c-general", { ...PHOTO, x: 0.5, y: 0.5 }],
    ]);
    expect(asked(state, "orgs.setChatPrefs")).toEqual([]);
    expect(phone.back).toBe(1);
  });

  test("dragged past its side stops there", async () => {
    const { state, drag } = await open({ all: true });
    await drag(-2000, 0);
    await press("Use this photo");
    expect(asked(state, "orgs.setChatPrefs").at(-1)?.at(-1)).toMatchObject({ wallpaper: { x: 1, y: 0.5 } });
  });

  test("with none picked, the page goes back", async () => {
    setPickedWallpaperPhoto(null);
    await show(<WallpaperPhotoPage />, { state: seedState() });
    expect(pressable("Use this photo")).toBeNull();
    expect(phone.back).toBe(1);
  });
});
