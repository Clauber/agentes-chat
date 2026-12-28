import { describe, expect, test } from "bun:test";
import type { Cam } from "../../src/features/live-files/canvas/camera";
import { arrowEnds, heldBy, tapOn, underTap } from "../../src/features/live-files/canvas/press";
import type { TalkPin } from "../../src/features/live-files/talk/logic";
import { canvasOf } from "../canvas-made";

const PHONE = { width: 400, height: 800, over: 100, under: 80 };
const HERE: Cam = { x: 0, y: 0, s: 1 };

const note = (x: number, y: number, over = {}) => ({ type: "note", x, y, w: 100, h: 100, ...over }) as const;

describe("what a finger on a canvas has under it", () => {
  const { view, idOf, names } = canvasOf({
    fair: { type: "frame", name: "Fair", x: 20, y: 200, w: 300, h: 300 },
    tent: note(40, 220, { parent: "fair" }),
    tiny: note(300, 700, { w: 6, h: 6 }),
  });
  const pin: TalkPin = { messageId: "m1", author: { type: "person", id: "u" }, n: 1, at: { x: 100, y: 260 } };
  const at = (x: number, y: number, cam = HERE) => {
    const under = underTap({ x, y }, cam, PHONE, view, [pin]);
    return under && "id" in under ? names([under.id])[0] : (under?.pin ?? null);
  };

  test("a comment is taken by its face, which stands up and to the right of the place it speaks of", () => {
    expect([at(120, 240), at(96, 264), at(90, 270)]).toEqual(["m1", "m1", "tent"]);
    // It keeps its size on the screen, however far the canvas is.
    expect(at(50 + 30, 130 - 30, { x: 0, y: 0, s: 0.5 })).toBe("m1");
  });

  test("a section is taken by its name, its edge, and its inside while all of it is in sight", () => {
    expect([at(35, 180), at(20, 400), at(200, 450)]).toEqual(["fair", "fair", "fair"]);
    // Its name is no wider than its words.
    expect(at(150, 180)).toBeNull();
    // From close it is the ground one moves about on.
    const close: Cam = { x: 100, y: 200, s: 2 };
    expect(at((200 - 100) * 2, (450 - 200) * 2, close)).toBeNull();
  });

  test("something small is taken by a finger near it", () => {
    expect([at(314, 703), at(330, 703)]).toEqual(["tiny", null]);
  });

  test("a line is taken by a finger near it, but not by one on the thing it ends beside", () => {
    const drawn = canvasOf({
      tent: note(0, 0),
      fair: note(200, 0),
      photo: { type: "image", asset: "a", x: 0, y: 300, w: 300, h: 200 },
      way: { type: "arrow", from: { shape: "tent" }, to: { shape: "fair" } },
      over: { type: "arrow", from: { x: 20, y: 400 }, to: { x: 280, y: 400 } },
    });
    const on = (x: number, y: number) => {
      const under = underTap({ x, y }, HERE, PHONE, drawn.view, []);
      return under && "id" in under ? drawn.names([under.id])[0] : null;
    };
    expect([on(150, 60), on(150, 70)]).toEqual(["way", null]);
    // Its end is as near, from inside of the note.
    expect([on(95, 50), on(105, 50)]).toEqual(["tent", "way"]);
    // One that runs over a picture is on it.
    expect([on(150, 410), on(150, 420), on(150, 305)]).toEqual(["over", "photo", "photo"]);
  });

  test("what an arrow is drawn between ties it: a section by its edge, a thing anywhere on it", () => {
    const [tent, fair] = [{ shape: idOf("tent") }, { shape: idOf("fair") }];
    expect(arrowEnds([90, 270, 320, 400], 1, view)).toEqual({ from: tent, to: fair });
    expect(arrowEnds([90, 270, 250, 400], 1, view)).toEqual({ from: tent, to: { x: 250, y: 400 } });
    // Within one thing it points at something on it. Hardly drawn at all, it isn't there.
    expect(arrowEnds([50, 230, 130, 310], 1, view)).toEqual({ from: { x: 50, y: 230 }, to: { x: 130, y: 310 } });
    expect(arrowEnds([90, 270, 98, 270], 1, view)).toBeNull();
  });
});

describe("what a tap and a hold on a thing are about", () => {
  const { view, idOf, names } = canvasOf(
    {
      words: note(0, 0, { text: "Tents" }),
      photo: { type: "image", asset: "a", x: 200, y: 0, w: 100, h: 100 },
      page: { type: "html", artifact: "f1", x: 400, y: 0, w: 100, h: 100 },
      title: note(0, 300),
      button: note(0, 400),
    },
    { Screen: ["title", "button"] },
  );
  const tap = (name: string, chosen: string[], { several = false, edits = true } = {}) => {
    const does = tapOn(idOf(name), { chosen: chosen.map(idOf), view, several, edits });
    return "chooses" in does ? names(does.chooses) : Object.entries(does).map(([what, id]) => `${what} ${names([id])}`);
  };

  test("the first one chooses it, the next one goes into it", () => {
    expect(tap("words", ["photo"])).toEqual(["words"]);
    expect(tap("words", ["words"])).toEqual(["writes words"]);
    expect(tap("page", ["page"])).toEqual(["opens page"]);
    expect(tap("photo", ["photo"])).toEqual(["nears photo"]);
    // Who only reads sees its words from close.
    expect(tap("words", ["words"], { edits: false })).toEqual(["nears words"]);
  });

  test("what holds together is chosen as one, then piece by piece", () => {
    expect(tap("title", [])).toEqual(["button", "title"]);
    expect(tap("title", ["button", "title"])).toEqual(["title"]);
    expect(tap("button", ["title"])).toEqual(["button"]);
    expect(tap("title", ["title"])).toEqual(["writes title"]);
  });

  test("choosing several, a tap puts a thing among them or takes it out, with all that holds it together", () => {
    const several = { several: true };
    expect(tap("title", ["words"], several)).toEqual(["button", "title", "words"]);
    expect(tap("title", ["words", "title", "button"], several)).toEqual(["words"]);
    expect(tap("words", ["words"], several)).toEqual([]);
  });

  test("a hold is about all that is chosen where the finger is on it, else about what is there", () => {
    const held = (name: string, chosen: string[]) => names(heldBy(idOf(name), { chosen: chosen.map(idOf), view }));
    expect(held("words", ["words", "photo"])).toEqual(["photo", "words"]);
    expect(held("title", ["words", "photo"])).toEqual(["button", "title"]);
  });
});
