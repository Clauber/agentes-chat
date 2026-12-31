/** What one puts on a canvas from the phone and does to it with the glass at its foot (ADR 0339), as the file has it. */
import { describe, expect, test } from "bun:test";
import type { Message } from "@agenteschat/client";
import { deleteShapes } from "@agenteschat/live/canvas";
import { richText } from "@agenteschat/live/rich";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { boxOf, type Canvas, camera, change, draw, JOAO, onScreen, openCanvas, pinch, slide, tap } from "../canvas";
import { library } from "../library";
import { caughtUp, drag, hand } from "../live";
import { animate, pans, spokenActions, tell } from "../native";
import { asked, controls, on, phone, press, seedState, settle, type, words } from "../render";

const { composerRequestFor, currentComposerRequest } = await import("../../src/features/chat/composer-request");
const { revealOnOpen } = await import("../../src/features/live-files/talk/store");
const { PEN_INKS } = await import("../../src/features/live-files/canvas/logic");
/** The blue of the pen and of the strong tones, as a canvas keeps it. */
const BLUE = PEN_INKS.find(({ key }) => key === "blue")?.color;

const NOTE = { type: "note", x: 0, y: 0, w: 200, h: 200, text: "Buy flour" } as const;
const STAR = { type: "shape", kind: "star", x: 400, y: 0, w: 160, h: 160 } as const;
const PHOTO = { type: "image", asset: "shop", x: 0, y: 0, w: 400, h: 300, nw: 800, nh: 600 } as const;
const BELOW = { x: 100, y: 400 };
const TALK = { channelId: "talk", rootId: "root", count: 0, lastAt: null, participants: [], working: false };

/** João's message in the file's conversation, `more` of it said. */
const said = (id: string, more: Partial<Message> = {}): Message => ({
  id,
  channelId: "talk",
  threadId: null,
  author: { type: "person", id: "u-joao" },
  body: id,
  mentionedAgentIds: [],
  agentRunId: null,
  createdAt: "2026-10-14T13:00:00.000Z",
  ...more,
});
/** What was put there last. */
const last = (page: Canvas) => page.now().list.at(-1);
const lit = (name: string) => on().getByRole("radio", { name }).getAttribute("aria-checked");

describe("the tools", () => {
  test("open with the pen in hand, which draws in its ink and width and stays there for the next line", async () => {
    const page = await openCanvas({ note: NOTE });
    await press("Tools");
    expect([lit("Black"), lit("Medium")]).toEqual(["true", "true"]);
    await press("Blue");
    await press("Thick");
    await draw(page, "note", BELOW, { x: 300, y: 400 });
    await caughtUp();
    expect(last(page)).toMatchObject({ type: "draw", stroke: BLUE, by: { id: "u-walter" } });
    // Over the note, and the note is where it was.
    expect(boxOf(page, "note")).toMatchObject({ x: 0, y: 0 });
    // A tap is a dot.
    await tap(page, { x: 300, y: 300 });
    await caughtUp();
    expect(page.now().list.map(({ type }) => type)).toEqual(["note", "draw", "draw"]);
    expect([lit("Blue"), lit("Thick")]).toEqual(["true", "true"]);
    // What one just did is a touch away from being undone.
    await press("Undo");
    await caughtUp();
    expect(page.now().list.map(({ type }) => type)).not.toEqual(["note", "draw", "draw"]);
    await press("Close");
    expect(controls()).toContain("Tools");
  });

  test("an arrow is tied to what it goes from and to, and follows them", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR });
    await press("Tools");
    await press("Arrow");
    await press("Curved");
    await draw(page, "note", { x: 300, y: 80 }, "star");
    await caughtUp();
    expect(last(page)).toMatchObject({
      type: "arrow",
      route: "curve",
      from: { shape: page.idOf("note") },
      to: { shape: page.idOf("star") },
    });
    // One too short to be meant is none.
    await draw(page, BELOW, { x: BELOW.x + 10, y: BELOW.y });
    await caughtUp();
    expect(page.now().list).toHaveLength(3);
    // Down with it, and a finger takes things again.
    await press("Arrow");
    await tap(page, "note");
    await slide(page, "note", { x: 0, y: 300 });
    await caughtUp();
    expect(Math.round(boxOf(page, "note").y)).toBe(300);
  });

  test("a form goes in free room and into one's hands, to be written in", async () => {
    const page = await openCanvas({ note: NOTE });
    await press("Tools");
    await press("Shapes");
    await press("Ellipse");
    await caughtUp();
    const made = last(page);
    expect(made).toMatchObject({ type: "shape", kind: "ellipse" });
    expect((made?.y ?? 0) + (made?.h ?? 0) <= 0 || (made?.x ?? 0) >= 200 || (made?.y ?? 0) >= 200).toBe(true);
    await press("Ellipse, Write something");
    await caughtUp();
    await hand.type("Open");
    await caughtUp();
    expect(richText(last(page)?.text ?? [])).toBe("Open");
  });

  test("photos go side by side into one's hands, and out of the way of who writes by then", async () => {
    let lands = () => {};
    const page = await openCanvas(
      { note: { ...NOTE, w: 2000, h: 2000 } },
      {
        server: ({ live }) => {
          const { uploadAsset } = live;
          live.uploadAsset = async (...photo) => {
            if (page.now().list.length > 1) await new Promise<void>((there) => (lands = there));
            return uploadAsset(...photo);
          };
        },
      },
    );
    library.picks = ["shop.jpg", "door.heic"];
    // From so close that there is no room for them in sight.
    await pinch(8, { x: phone.width / 2, y: phone.height / 2 });
    await press("Tools");
    await press("Photo");
    await caughtUp();
    expect(page.now().list.map(({ type }) => type)).toEqual(["note", "image", "image"]);
    expect(words()).toContain("2 images");
    // All of both comes in sight.
    for (const { x, y, w, h } of page.now().list.slice(1)) {
      const [from, to] = [onScreen(page, { x, y }), onScreen(page, { x: x + w, y: y + h })];
      expect([from.x >= 0 && to.x <= phone.width, from.y >= 0 && to.y <= phone.height]).toEqual([true, true]);
    }

    library.picks = ["oven.jpg"];
    await tap(page, { x: -100, y: -100 });
    await caughtUp(320);
    await press("Photo");
    expect(controls()).toContain("Sending… (off)");
    await press("Note");
    await hand.type("Hot");
    await act(async () => lands());
    await caughtUp();
    expect(hand.shown).toBe("Hot|");
    expect(page.now().list.filter(({ type }) => type === "image")).toHaveLength(3);
    await press("Done");
    await caughtUp();
    expect(controls()).toContain("Note, Hot");
  });
});

describe("what is chosen", () => {
  test("takes another colour from the glass, each by what it is", async () => {
    const page = await openCanvas({ note: NOTE, star: STAR });
    await tap(page, "note");
    await press("Note color");
    expect(lit("Yellow")).toBe("true");
    await press("Pink");
    await caughtUp();
    expect(page.now().byId.get(page.idOf("note"))?.color).toBe("pink");
    // They stay open from one thing to the next, with what that one takes.
    await tap(page, "star");
    await press("Blue, Strong tones");
    await caughtUp();
    expect(page.now().byId.get(page.idOf("star"))?.fill).toBe(BLUE);
    await press("No fill");
    await caughtUp();
    expect(page.now().byId.get(page.idOf("star"))?.fill).toBe("none");
  });

  test("is what the agent is asked about, and is let go of only once that is sent", async () => {
    const state = seedState();
    const page = await openCanvas({ note: NOTE, star: STAR }, { state, file: { conversation: TALK } });
    await tap(page, "note");
    await press("Ask Ada for a change");
    await caughtUp();
    // A tap elsewhere only puts the place to write away.
    await tap(page, "star");
    await caughtUp();
    expect(controls()).toContain("Note, Buy flour");
    await press("Ask Ada for a change");
    await type("Ask Ada for a change", "Make it a list");
    await press("Send");
    expect(asked(state, "chat.post")[0]?.[2]).toMatchObject({
      body: "@ada Make it a list",
      liveRef: { artifactId: page.id, selection: { shapes: [page.idOf("note")] } },
    });
    await caughtUp();
    expect(controls()).not.toContain("Note, Buy flour");
  });
});

test("asked while a new text says nothing yet, the agent hears of the canvas, for the text goes", async () => {
  const state = seedState();
  const page = await openCanvas({ note: NOTE }, { state, file: { conversation: TALK } });
  await press("Tools");
  await press("Text");
  await caughtUp();
  await press("Ask Ada for a change");
  await caughtUp();
  await type("Ask Ada for a change", "Add a title");
  await press("Send");
  const [post] = asked(state, "chat.post");
  expect(post?.[2]).toMatchObject({ body: "@ada Add a title", threadId: "root" });
  expect(post?.[2]).not.toHaveProperty("liveRef");
  expect(page.now().list).toHaveLength(1);
});

describe("a picture", () => {
  /** The window over it, which takes a finger by itself. */
  const cuts = async (page: Canvas, from: { x: number; y: number }, by: { x: number; y: number }) => {
    const window = on().getByTestId("crop").querySelector("[data-gesture]") as Element;
    expect(pans.get(window)).toHaveLength(1);
    const { s } = camera();
    await drag(window, onScreen(page, from), { x: by.x * s, y: by.y * s });
    await act(async () => animate());
  };

  test("is cut by the sides of a window, and kept as it was by the ×", async () => {
    const page = await openCanvas({ shop: PHOTO });
    await tap(page, "shop");
    await press("Crop");
    await caughtUp();
    await cuts(page, { x: 0, y: 150 }, { x: 100, y: 0 });
    await press("Cancel");
    await caughtUp();
    expect(page.now().byId.get(page.idOf("shop"))).toMatchObject({ x: 0, w: 400 });

    await press("Crop");
    await caughtUp();
    await cuts(page, { x: 0, y: 150 }, { x: 100, y: 0 });
    await press("Apply");
    await caughtUp();
    const { x, w, h, crop } = page.now().byId.get(page.idOf("shop")) ?? {};
    expect([x, w, h].map((v) => Math.round(v ?? 0))).toEqual([100, 300, 300]);
    expect(crop?.x).toBeCloseTo(0.25, 1);
    expect(on().queryAllByTestId("crop")).toHaveLength(0);
  });

  test("someone else deletes while it is being cut says so", async () => {
    const page = await openCanvas({ shop: PHOTO, note: { ...NOTE, y: 400 } });
    await tap(page, "shop");
    await press("Crop");
    await caughtUp();
    await change(page, (doc) => deleteShapes(doc, [page.idOf("shop")], null));
    await caughtUp();
    expect(words()).toContain("Someone just deleted that");
    expect(on().queryAllByTestId("crop")).toHaveLength(0);
    expect(controls()).toContain("Tools");
  });
});

describe("comments", () => {
  test("go to the place one taps, and one that is there opens at a tap on its face", async () => {
    const state = seedState();
    const page = await openCanvas(
      { note: NOTE },
      {
        state,
        file: { conversation: TALK },
        server: (_, artifactId) => {
          const liveRef = { artifactId, kind: "canvas", selection: { label: "Comment", point: { x: 100, y: 300 } } };
          state.messages = [said("root"), said("first", { threadId: "root", meta: { liveRef } })];
        },
      },
    );
    const { x, y } = onScreen(page, { x: 100, y: 300 });
    const { s } = camera();
    await press("More options");
    await press("Comment");
    expect(words()).toContain("Tap where you want to comment");
    await tap(page, "note");
    await caughtUp();
    expect(phone.opened).toEqual(["/chat/talk?thread=root"]);
    // With the keyboard up: the place is said, the words are what is left.
    expect(composerRequestFor(currentComposerRequest(), "talk")?.text).toBe("");
    expect(words()).not.toContain("Tap where you want to comment");
    // Its face stands over the place it speaks of, to the right.
    const plate = { x: 100 + 18 / s, y: 300 - 18 / s };
    expect(onScreen(page, plate).x - x).toBeCloseTo(18, 0);
    expect(y - onScreen(page, plate).y).toBeCloseTo(18, 0);
    await tap(page, plate);
    await caughtUp();
    expect(phone.opened.at(-1)).toBe("/chat/talk?thread=root&m=first");
  });
});

describe("where one looks", () => {
  test("with nothing in sight there is a way back to all of it", async () => {
    const page = await openCanvas({ note: NOTE });
    const whole = camera();
    await slide(page, BELOW, { x: 0, y: 3000 });
    await caughtUp(200);
    await press("Fit everything");
    await act(async () => animate());
    await caughtUp(200);
    expect(camera()).toEqual(whole);
    expect(controls()).not.toContain("Fit everything");
  });

  test("so there is while no more than an edge of it peeks in", async () => {
    const page = await openCanvas({ note: NOTE });
    const { x: right } = onScreen(page, { x: NOTE.x + NOTE.w, y: 0 });
    await slide(page, BELOW, { x: (20 - right) / camera().s, y: 0 });
    await caughtUp(200);
    expect(controls()).toContain("Fit everything");
  });

  test("a message about a thing comes to it, chosen, no closer than its own size", async () => {
    const page = await openCanvas({ note: NOTE, star: { ...STAR, x: 9000 } });
    await act(async () => revealOnOpen(page.id, { label: "Star", shapes: [page.idOf("star")] } as never, "m"));
    await caughtUp();
    expect(controls()).toContain("Star, Write something");
    expect(camera().s).toBe(1);
    const { x, y } = onScreen(page, "star");
    expect([x > 0 && x < phone.width, y > 0 && y < phone.height]).toEqual([true, true]);
  });

  test("someone's name leads to where they are, and one's own finger ends the going along", async () => {
    const page = await openCanvas({ note: NOTE });
    const view = (x: number) => ({ x, y: 0, w: 400, h: 300, zoom: 1 });
    await page.here(JOAO, { mode: "editing", view: view(4000) });
    await press(/João/);
    await caughtUp();
    const there = onScreen(page, { x: 4200, y: 150 });
    expect(Math.abs(there.x - phone.width / 2)).toBeLessThan(2);
    await page.here(JOAO, { mode: "editing", view: view(6000) });
    expect(Math.abs(onScreen(page, { x: 6200, y: 150 }).x - phone.width / 2)).toBeLessThan(2);
    await slide(page, { x: 6200, y: 150 }, { x: 0, y: 50 });
    const mine = camera();
    await page.here(JOAO, { mode: "editing", view: view(8000) });
    expect(camera()).toEqual(mine);
  });
});

test("a screen reader goes through it thing by thing, opens a thing's menu and writes in one", async () => {
  const page = await openCanvas({ star: STAR, note: NOTE, far: { ...NOTE, y: 5000, text: "Close at six" } });
  const board = () => document.querySelector("[role=slider]");
  expect(board()).toBeNull();
  await act(async () => tell("screenReaderChanged", true));
  expect(board()?.getAttribute("aria-valuetext")).toBe("3 items");
  const does = async (action: string) => {
    const el = board();
    await act(async () => el && spokenActions.get(el)?.run(action));
    await settle();
    return board()?.getAttribute("aria-valuetext");
  };
  // From the first of them, in the order one reads, whatever the order they were made in.
  expect(await does("increment")).toBe("Note, Buy flour");
  expect(await does("increment")).toBe("Star, Write something");
  // What is out of sight comes into it.
  expect(await does("increment")).toBe("Note, Close at six");
  const { y } = onScreen(page, "far");
  expect(y > 0 && y < phone.height).toBe(true);
  expect(await does("decrement")).toBe("Star, Write something");
  await does("activate");
  await hand.type("Open");
  await press("Done");
  await caughtUp();
  expect(board()?.getAttribute("aria-valuetext")).toBe("Star, Open");
  await does("More options");
  expect(controls()).toContain("Delete");
  await act(async () => tell("screenReaderChanged", false));
});
