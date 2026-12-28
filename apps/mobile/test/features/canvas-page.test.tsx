/** A canvas on the phone under a finger (ADR 0339): choosing, writing, moving and what its menus do, as the file has it. */
import { describe, expect, test } from "bun:test";
import { LIVE_UNDO_CAPTURE_MS } from "@agenteschat/client";
import { addShape, deleteShapes, updateShape } from "@agenteschat/live/canvas";
import { richText } from "@agenteschat/live/rich";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { boxOf, type Canvas, camera, change, hold, JOAO, me, onScreen, openCanvas, pinch, slide, tap } from "../canvas";
import { caughtUp, hand } from "../live";
import { animate, given, keys, styleOf } from "../native";
import { controls, on, phone, press, pressable, words } from "../render";

const NOTE = { type: "note", x: 0, y: 0, w: 200, h: 200, text: "Buy flour" } as const;
const TEXT = { type: "text", x: 0, y: 300, w: 320, h: 40, text: "December" } as const;
const STAR = { type: "shape", kind: "star", x: 400, y: 0, w: 160, h: 160 } as const;
const BESIDE = { x: 300, y: 250 };
/** Past the time in which a second tap is a double one. */
const APART = 320;

/** What a thing says in the file, null once it is gone. */
const says = (page: Canvas, name: string) => {
  const shape = page.now().byId.get(page.idOf(name));
  return shape ? richText(shape.text ?? []) : null;
};
/** What the glass says one has in hand. */
const inHand = () => controls().filter((name) => /^(Note|Text|Star|Frame|Arrow), /.test(name));
/** The kinds of what is there now, in the order they are drawn. */
const kinds = (page: Canvas) => page.now().list.map(({ type }) => type);
const isWriting = () => document.activeElement instanceof HTMLTextAreaElement;
/** How large the thing that says this is drawn, in the world's units. */
function drawnAs(said: string) {
  let el: Element | null | undefined = on().getAllByText(said)[0];
  while (el && typeof styleOf(el).height !== "number") el = el.parentElement;
  const { width, height } = styleOf(el as Element);
  return [width, height].map((side) => Math.round(Number(side) / camera().s));
}
/** The phone says how tall it draws the words one writes, with the room around them. */
async function drawsWords(height: number) {
  const unseen = [...document.querySelectorAll("*")].find(
    (el) => given.get(el)?.onLayout && styleOf(el).opacity === 0,
  ) as Element;
  await act(async () => given.get(unseen)?.onLayout({ nativeEvent: { layout: { width: 200, height } } }));
  await caughtUp();
}

describe("a tap", () => {
  test("chooses a thing, and once more writes in it over the keyboard, each letter in the file as it is typed", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR });
    await tap(page, "note");
    expect(inHand()).toEqual(["Note, Buy flour"]);
    await tap(page, "note");
    await caughtUp();
    expect(hand.shown).toBe("Buy flour|");
    await hand.type(" and jam");
    await caughtUp();
    expect(says(page, "note")).toBe("Buy flour and jam");
    expect(me(page)).toMatchObject({ mode: "editing", sel: { canvas: [page.idOf("note")] } });
    // On the note one writes in, a finger is the field's.
    await tap(page, "note");
    expect(hand.shown).toBe("Buy flour and jam|");
    // Beside it the writing ends, and it is still in one's hands until one taps beside it again.
    await tap(page, BESIDE);
    await caughtUp(APART);
    expect([isWriting(), inHand()]).toEqual([false, ["Note, Buy flour and jam"]]);
    await tap(page, BESIDE);
    await caughtUp();
    expect(controls()).toContain("Tools");
    expect(me(page)?.sel).toBeUndefined();
    expect(phone).toMatchObject({ letGo: 0, unheard: 0, ahead: 0 });
  });

  test("on another thing while one writes ends the writing and takes that one", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR });
    await tap(page, "note");
    await tap(page, "note");
    await caughtUp();
    await hand.type("!");
    await tap(page, "star");
    await caughtUp();
    expect([isWriting(), says(page, "note"), inHand()]).toEqual([false, "Buy flour!", ["Star, Write something"]]);
  });

  test("on what holds together takes all of it, then the piece under the finger, then its words", async () => {
    const page = await openCanvas(
      { note: NOTE, title: TEXT, star: STAR },
      { groups: { "Home page": ["note", "title"] } },
    );
    await tap(page, "note");
    expect(words()).toContain("2 itemsHome page");
    await tap(page, "title");
    expect(inHand()).toEqual(["Text, December"]);
    await tap(page, "title");
    await caughtUp();
    expect(hand.shown).toBe("December|");
  });

  test("twice in a row on the plane shows all of it, and there comes to its own size where one tapped", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR });
    const whole = camera();
    await slide(page, BESIDE, { x: -500, y: 0 });
    await tap(page, BESIDE);
    await tap(page, BESIDE);
    expect(camera()).toEqual(whole);
    await caughtUp(APART);
    const at = onScreen(page, BESIDE);
    await tap(page, BESIDE);
    await tap(page, BESIDE);
    expect(camera().s).toBe(1);
    const now = onScreen(page, BESIDE);
    expect(Math.hypot(now.x - at.x, now.y - at.y)).toBeLessThan(1);
  });

  test("on what stands for a file opens the file, the second time", async () => {
    const page = await openCanvas(
      { menu: { type: "file", x: 0, y: 0, artifact: "menu" }, note: { ...NOTE, y: 300 } },
      {
        server: ({ artifacts }) => {
          const { get } = artifacts;
          const menu = {
            kind: "file",
            title: "Menu",
            content: { kind: "file", name: "menu.pdf", contentType: "application/pdf" },
          };
          artifacts.get = async (org, id) =>
            ({ ...(await get(org, id)), ...(id === "menu" ? { id, ...menu } : {}) }) as never;
        },
      },
    );
    await tap(page, "menu");
    expect(phone.opened).toEqual([]);
    expect(controls()).toContain("File, Menu");
    await tap(page, "menu");
    await caughtUp();
    expect(phone.opened).toEqual([{ pathname: "/file/[id]", params: { id: "menu" } }]);
  });
});

describe("what one writes in", () => {
  test("comes close enough to read over the keyboard, and then the canvas is back where it was", async () => {
    const page = await openCanvas({ note: NOTE, star: { ...STAR, y: -4000 } });
    const before = camera();
    await tap(page, "note");
    await tap(page, "note");
    await caughtUp();
    await act(async () => keys("onEnd", 336, 1));
    expect(camera().s).toBeGreaterThan(5 * before.s);
    const { x, y } = onScreen(page, "note");
    expect([x > 0 && x < phone.width, y > 0 && y < phone.height - 336]).toEqual([true, true]);
    await press("Done");
    await act(async () => keys("onEnd", 0, 0));
    await caughtUp();
    expect(camera()).toEqual(before);
  });

  test("is a step of undo by itself, however soon one does the next thing", async () => {
    const page = await openCanvas({ note: NOTE });
    await tap(page, "note");
    await tap(page, "note");
    await caughtUp();
    await hand.type("!");
    await press("Done");
    await caughtUp();
    await hold(page, "note");
    await press("Duplicate");
    await caughtUp();
    expect(kinds(page)).toEqual(["note", "note"]);
    await press("More options");
    await press("Undo");
    await caughtUp();
    expect([kinds(page), says(page, "note")]).toEqual([["note"], "Buy flour!"]);
  });
});

describe("a text", () => {
  test("made and left with nothing in it isn't kept, and undo knows nothing of it", async () => {
    const page = await openCanvas({ note: NOTE });
    await hold(page, { x: 100, y: 400 });
    await press("New text");
    await caughtUp();
    expect(hand.shown).toBe("|");
    expect(kinds(page)).toEqual(["note", "text"]);
    // Long enough for its going to be a step of undo by itself.
    await caughtUp(LIVE_UNDO_CAPTURE_MS + 100);
    await press("Done");
    await caughtUp();
    expect(kinds(page)).toEqual(["note"]);
    expect(inHand()).toEqual([]);
    await press("More options");
    await press("Undo");
    await caughtUp();
    expect(kinds(page)).toEqual(["note"]);
  });

  test("stands where the finger rested, and grows with the words one writes in it", async () => {
    const page = await openCanvas({ note: NOTE });
    await hold(page, { x: 100, y: 400 });
    await press("New text");
    await caughtUp();
    await hand.type("Christmas window");
    await drawsWords(97);
    const [, made] = page.now().list;
    expect(made).toMatchObject({ type: "text", h: 97 });
    expect((made?.x ?? 0) + (made?.w ?? 0) / 2).toBeCloseTo(100, 0);
  });

  test("in a note takes the room it has, and more once it needs it", async () => {
    const page = await openCanvas({ note: NOTE });
    await tap(page, "note");
    await tap(page, "note");
    await caughtUp();
    await hand.type(", jam, honey and all the ribbons that were left from last year");
    await drawsWords(97);
    expect(boxOf(page, "note").h).toBe(200);
    await drawsWords(231);
    expect(boxOf(page, "note")).toMatchObject({ y: 0, h: 231 });
  });
});

describe("a finger with something in it", () => {
  test("takes along what is chosen, and only that: anywhere else it moves the plane", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR });
    const before = camera();
    await slide(page, "star", { x: -100, y: 40 });
    await caughtUp();
    expect(boxOf(page, "star")).toMatchObject({ x: 400, y: 0 });
    expect(camera().x - before.x).toBeCloseTo(-100 * before.s, 0);
    await tap(page, "star");
    const still = camera();
    await slide(page, "star", { x: 60, y: 40 });
    await caughtUp();
    const { x, y } = boxOf(page, "star");
    expect([Math.round(x), Math.round(y)]).toEqual([460, 40]);
    expect(camera()).toEqual(still);
    expect(inHand()).toEqual(["Star, Write something"]);
    expect(boxOf(page, "note")).toMatchObject({ x: 0, y: 0 });
  });

  test("pulls the handle at its corner, and a locked one goes nowhere", async () => {
    const page = await openCanvas({ note: NOTE, star: { ...STAR, locked: true } });
    await tap(page, "note");
    // It grows with the finger, and the file hears of it once.
    const meanwhile = async () => {
      await act(async () => animate());
      await caughtUp();
      expect([drawnAs("Buy flour"), boxOf(page, "note").w]).toEqual([[250, 230], 200]);
    };
    await slide(page, { x: 200, y: 200 }, { x: 50, y: 30 }, { meanwhile });
    await caughtUp();
    const { x, y, w, h } = boxOf(page, "note");
    expect([x, y, Math.round(w), Math.round(h)]).toEqual([0, 0, 250, 230]);
    await tap(page, "star");
    await slide(page, "star", { x: 60, y: 40 });
    await slide(page, { x: 560, y: 160 }, { x: 50, y: 50 });
    await caughtUp();
    expect(boxOf(page, "star")).toEqual({ x: 400, y: 0, w: 160, h: 160 });
  });

  test("drops a thing in the section it lets go of it on, which takes it along from then on", async () => {
    const section = { type: "frame", name: "Window", x: 0, y: 400, w: 600, h: 400 } as const;
    const page = await openCanvas({ section, note: NOTE });
    await tap(page, "note");
    await slide(page, "note", { x: 100, y: 500 });
    await caughtUp();
    expect(page.now().byId.get(page.idOf("note"))?.parent).toBe(page.idOf("section"));
    await tap(page, { x: 10, y: 395 });
    expect(inHand()).toEqual(["Frame, Window"]);
    await slide(page, { x: 550, y: 750 }, { x: 0, y: 100 });
    await caughtUp();
    expect(Math.round(boxOf(page, "note").y)).toBe(600);
  });

  test("two of them zoom about where they are, and what one had chosen stays so", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR });
    await tap(page, "note");
    const at = onScreen(page, "star");
    const { s } = camera();
    await pinch(2, at);
    expect(camera().s).toBeCloseTo(2 * s, 5);
    const now = onScreen(page, "star");
    expect(Math.hypot(now.x - at.x, now.y - at.y)).toBeLessThan(1);
    expect(inHand()).toEqual(["Note, Buy flour"]);
  });
});

describe("a finger that rests", () => {
  test("on a thing says what may be done to it, and what goes comes back by the notice's Undo", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR });
    await hold(page, "note");
    expect(controls()).toEqual([
      "Ask Ada for a change",
      "Edit the text",
      "Copy text",
      "Duplicate",
      "Choose others too",
      "Bring to front",
      "Send to back",
      "Delete",
    ]);
    await press("Delete");
    await caughtUp();
    expect([kinds(page), inHand()]).toEqual([["shape"], []]);
    expect(words()).toContain("Deleted");
    await press("Undo");
    await caughtUp();
    expect(kinds(page)).toEqual(["note", "shape"]);
  });

  test("a copy stands beside what it is of, in one's hands", async () => {
    const page = await openCanvas({ note: NOTE });
    await hold(page, "note");
    await press("Duplicate");
    await caughtUp();
    const [, copy] = page.now().list;
    expect(copy).toMatchObject({ type: "note", x: 24, y: 24, w: 200, h: 200 });
    expect(me(page)?.sel).toEqual({ canvas: [copy?.id ?? ""] });
  });

  test("several are chosen one after another, until one says that is all of them", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR, title: TEXT });
    await hold(page, "note");
    await press("Choose others too");
    await tap(page, "star");
    await tap(page, "title");
    expect(words()).toContain("3 items");
    // Once more on one of them leaves it out, and beside them all nothing is let go of.
    await tap(page, "star");
    await tap(page, BESIDE);
    expect(words()).toContain("2 items");
    await press("Done");
    await slide(page, "note", { x: 0, y: -100 });
    await caughtUp();
    expect([boxOf(page, "note").y, boxOf(page, "title").y].map(Math.round)).toEqual([-100, 200]);
    await tap(page, "star");
    expect(inHand()).toEqual(["Star, Write something"]);
  });

  test("on another thing while one chooses several, that is one of them", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR, title: TEXT });
    await hold(page, "note");
    await press("Choose others too");
    await hold(page, "star");
    await press("Delete");
    await caughtUp();
    expect(kinds(page)).toEqual(["text"]);
  });

  test("an arrow's label and a section's name are written the same way", async () => {
    const page = await openCanvas({
      note: NOTE,
      star: STAR,
      arrow: { type: "arrow", from: { shape: "note" }, to: { shape: "star" } },
      section: { type: "frame", name: "Window", x: 0, y: 400, w: 600, h: 400 },
    });
    await hold(page, "arrow");
    await press("Label");
    await caughtUp();
    await hand.type("then");
    await tap(page, { x: 10, y: 395 });
    await caughtUp();
    await tap(page, { x: 10, y: 395 });
    expect(inHand()).toEqual(["Frame, Window"]);
    await press("Frame, Window");
    await caughtUp();
    expect(hand.shown).toBe("Window|");
    await hand.type(" 2");
    await press("Done");
    await caughtUp();
    const { byId } = page.now();
    expect(byId.get(page.idOf("arrow"))?.label).toBe("then");
    expect(byId.get(page.idOf("section"))?.name).toBe("Window 2");
  });
});

describe("while someone else changes it", () => {
  test("what is in one's hands and goes is let go of, and the one written in says so", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR });
    await tap(page, "star");
    await change(page, (doc) => deleteShapes(doc, [page.idOf("star")], null));
    await caughtUp();
    expect(controls()).toContain("Tools");
    expect(me(page)?.sel).toBeUndefined();
    await tap(page, "note");
    await tap(page, "note");
    await caughtUp();
    await change(page, (doc) => deleteShapes(doc, [page.idOf("note")], null));
    await caughtUp();
    expect(isWriting()).toBe(false);
    expect(words()).toContain("Someone just deleted that");
    expect(words()).toContain("Blank canvas");
  });

  test("the glass says a thing as it is now, and what they put there is drawn, also with less motion", async () => {
    const page = await openCanvas({ note: NOTE });
    await tap(page, "note");
    await change(page, (doc) => {
      updateShape(doc, page.idOf("note"), { text: "Buy rye" }, null);
      addShape(doc, { ...NOTE, x: 300, text: "Call Ana", by: JOAO }, null);
    });
    await caughtUp();
    expect(inHand()).toEqual(["Note, Buy rye"]);
    expect(words()).toContain("Call Ana");
  });
});

describe("who only reads it", () => {
  test("looks and copies, and nothing they do changes it", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR }, { mode: "view" });
    expect(controls()).not.toContain("Tools");
    expect(words()).toContain("Read-only");
    await tap(page, "note");
    await slide(page, "note", { x: 100, y: 0 });
    const far = camera().s;
    await tap(page, "note");
    await caughtUp();
    // Once more on it, one looks at it from close.
    expect([isWriting(), camera().s > far]).toEqual([false, true]);
    await hold(page, "note");
    expect(pressable("Delete")).toBeNull();
    await press("Copy text");
    expect(phone.copied).toEqual(["Buy flour"]);
    await hold(page, BESIDE);
    expect(controls()).toEqual(["Comment", "Fit everything"]);
    expect(page.now().list).toHaveLength(2);
    expect(boxOf(page, "note")).toMatchObject({ x: 0, y: 0 });
    expect(me(page)?.mode).toBe("viewing");
  });
});
