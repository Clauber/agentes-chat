import { describe, expect, test } from "bun:test";
import { type FileActionKey, fileMenuOf } from "../../src/features/files/logic";
import { sfSymbolOf } from "../../src/ui/icons.sf";

const ALL = ["delete", "move", "rename", "share", "drive", "show", "sendCopy", "download", "copyText", "copyImage"];
const runs = Object.fromEntries([...ALL, "photos", "open"].map((key) => [key, () => {}]));
const keys = (view: Parameters<typeof fileMenuOf>[0], inDrive: boolean, only?: FileActionKey[]) =>
  fileMenuOf(view, inDrive, only ? Object.fromEntries(only.map((key) => [key, () => {}])) : runs).map((c) => c.key);

describe("a file's menu, the same in every place", () => {
  test("one order, whatever order the place names them in", () => {
    expect(keys("image", true)).toEqual([
      "open",
      "photos",
      "copyImage",
      "copyText",
      "download",
      "sendCopy",
      "show",
      "drive",
      "share",
      "rename",
      "move",
      "delete",
    ]);
  });

  test("only what the place can do", () => {
    expect(keys("other", true, ["delete", "sendCopy", "open"])).toEqual(["open", "sendCopy", "delete"]);
  });

  test("Photos takes pictures and videos, Copy image a picture alone", () => {
    expect(keys("video", true, ["photos", "copyImage"])).toEqual(["photos"]);
    expect(keys("pdf", true, ["photos", "copyImage"])).toEqual([]);
  });

  test("a file outside the Drive isn't shared, found or arranged there", () => {
    expect(keys("pdf", false)).toEqual(["open", "copyText", "download", "sendCopy", "show", "delete"]);
  });

  test("its details not come yet: only what works from its reference", () => {
    expect(keys(null, true)).toEqual(["open", "download"]);
  });

  test("every action has its symbol in the iPhone's own menu", () => {
    for (const c of fileMenuOf("image", true, runs)) expect(sfSymbolOf(c.icon)).toBeTruthy();
  });
});
