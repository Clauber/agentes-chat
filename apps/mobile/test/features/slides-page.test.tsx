import { describe, expect, test } from "bun:test";
import { LIVE_UNDO_CAPTURE_MS } from "@agenteschat/client";
import { LIVE_LIMITS } from "@agenteschat/live";
import { deleteElements, deleteSlides, moveSlide, setHidden } from "@agenteschat/live/slides";
import type * as Y from "yjs";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { library } from "../library";
import { asKeysGo, caughtUp, hand } from "../live";
import { styleOf } from "../native";
import { asked, controls, field, phone, press, pressable, seedState, type, words } from "../render";
import { box, joaoAt, me, notes, openDeck, parts, says, swipeTo, wordsStay } from "../slides";

const { revealOnOpen } = await import("../../src/features/live-files/talk/store");
const { setFollowing } = await import("../../src/features/live-files/shared/follow");

const PLAN = { title: "The plan", body: "Open in May" };
const QUESTIONS = { layout: "title-only", title: "Questions" } as const;
const THANKS = { layout: "title-only", title: "Thank you" } as const;

wordsStay();

describe("writing on a slide", () => {
  test("a tap on a box writes in it over the keyboard, the slide changing with each letter", async () => {
    const page = await openDeck([PLAN], { at: 0 });
    await press("Title: The plan");
    expect(hand.shown).toBe("The plan|");
    await hand.type(" for May");
    await caughtUp();
    expect(controls()).toContain("Title: The plan for May");
    expect(says(page, "title")).toBe("The plan for May");
    const { id } = box(page, "title");
    expect(me(page)).toMatchObject({ mode: "editing", at: { slide: page.ids[0] }, sel: { slide: [id] } });
    // To another box, the keyboard stays.
    await press("Text: Open in May");
    expect(hand.shown).toBe("Open in May|");
    expect(phone).toMatchObject({ letGo: 0, unheard: 0, ahead: 0 });
    await press("Done");
    await caughtUp();
    expect(controls()).toContain("Ask Ada for a change");
    expect(me(page)).toMatchObject({ mode: "viewing", at: { slide: page.ids[0] } });
    expect(me(page)?.sel).toBeUndefined();
  });

  test("a text box made here and left with nothing in it isn't kept, and undo knows nothing of it", async () => {
    const page = await openDeck([QUESTIONS], { at: 0 });
    const add = async () => {
      await press("Add");
      await press("Text");
      await caughtUp();
    };
    const undo = async () => {
      await press("More options");
      await press("Undo");
      await caughtUp();
    };
    await add();
    expect(hand.shown).toBe("|");
    expect(parts(page)).toHaveLength(2);
    // Long enough for its going to be a step of undo by itself.
    await caughtUp(LIVE_UNDO_CAPTURE_MS + 100);
    await press("Done");
    await caughtUp();
    expect(parts(page)).toHaveLength(1);
    await undo();
    expect(parts(page)).toHaveLength(1);
    // With words in it, it is.
    await add();
    await hand.type("Ask Ana");
    await press("Done");
    await caughtUp();
    expect(controls()).toContain("Text box: Ask Ana");
  });

  test("the keyboard goes first, and the glass changes once it is on its way down with it", async () => {
    await openDeck([PLAN], { at: 0 });
    const writes = () => controls().includes("Done");
    await press("Title: The plan");
    await caughtUp();
    expect(await asKeysGo(() => press("Done"), writes)).toBe(true);
    expect(writes()).toBe(false);
    await act(async () => field("Speaker notes").focus());
    expect(await asKeysGo(() => press("Done"), writes)).toBe(true);
    expect(writes()).toBe(false);
  });

  test("a box of the slide's own stays when it is left with nothing in it", async () => {
    const page = await openDeck([PLAN], { at: 0 });
    await press("Title: The plan");
    await hand.choose(0, "The plan".length);
    await hand.delete();
    await press("Done");
    await caughtUp();
    expect(says(page, "title")).toBe("");
    expect(controls()).toContain("Title");
  });

  test("words past what a slide holds stay out, and it is said", async () => {
    const page = await openDeck([PLAN], { at: 0 });
    await press("Title: The plan");
    await hand.type("a".repeat(LIVE_LIMITS.slides.textChars));
    expect(hand.shown).toBe("The plan|");
    await caughtUp();
    expect(says(page, "title")).toBe("The plan");
    expect(words()).toContain("too");
  });

  test("the box someone else takes out while one writes in it closes, and it is said", async () => {
    const page = await openDeck([PLAN], { at: 0 });
    await press("Text: Open in May");
    const { id } = box(page, "body");
    page.server.edit(page.id, (doc: Y.Doc) => deleteElements(doc, page.ids[0] ?? "", [id], null));
    await caughtUp();
    expect(controls()).toContain("Ask Ada for a change");
    expect(controls()).not.toContain("Done");
    expect(words()).toContain("Someone just deleted that");
  });

  test("the notes are written where they stand, for this slide", async () => {
    const page = await openDeck([PLAN, QUESTIONS], { at: 0 });
    await act(async () => field("Speaker notes").focus());
    await hand.type("Smile.");
    await caughtUp();
    expect(notes(page)).toBe("Smile.");
    expect(me(page)).toMatchObject({ mode: "editing" });
    expect(controls()).toContain("Done");
    await press("Slide 2");
    await caughtUp();
    expect(field("Speaker notes").value).toBe("");
    expect(controls()).not.toContain("Done");
    await press("Slide 1");
    // Nobody writes there now.
    expect(controls()).not.toContain("Done");
    expect(field("Speaker notes").value).toBe("Smile.");
  });
});

describe("what may be done to a part of a slide", () => {
  test("a hold on it says what, and does it", async () => {
    const page = await openDeck([PLAN], { at: 0 });
    await press("Title: The plan", { hold: 500 });
    expect(controls()).toEqual(["Ask Ada for a change", "Edit text", "Copy text", "Bring to front", "Delete"]);
    await press("Copy text");
    expect(phone.copied).toEqual(["The plan"]);
    await press("Title: The plan", { hold: 500 });
    await press("Edit text");
    expect(hand.shown).toBe("The plan|");
    await press("Text: Open in May", { hold: 500 });
    await press("Delete");
    await caughtUp();
    expect(parts(page).map(({ role }) => role)).toEqual(["title"]);
  });

  test("an empty picture takes a photo at a tap, and one that is there is changed from its menu", async () => {
    const page = await openDeck([{ layout: "image-left", title: "The shop" }], { at: 0 });
    library.picks = [];
    await press("Image");
    await caughtUp();
    expect(parts(page).find(({ type }) => type === "image")?.asset).toBeUndefined();
    library.picks = ["shop.jpg"];
    await press("Image");
    await caughtUp();
    const first = parts(page).find(({ type }) => type === "image")?.asset;
    expect(first).toBeTruthy();
    await press("Image");
    expect(controls()).toContain("Replace image");
    await press("Show it whole");
    await caughtUp();
    expect(parts(page).find(({ type }) => type === "image")).toMatchObject({ asset: first, fit: "contain" });
  });

  test("who only reads it copies its words, and nothing else a finger does counts as theirs", async () => {
    const page = await openDeck([{ ...PLAN, notes: "Smile." }, QUESTIONS], { at: 0, mode: "view" });
    expect(controls()).not.toContain("Add");
    expect(words()).toContain("Smile.");
    expect(words()).toContain("Read-only");
    const joao = await joaoAt(page, 0);
    await act(async () => setFollowing(page.id, joao));
    // A tap on its words isn't the start of writing: they still go where João goes.
    await press(toPressText("The plan"));
    expect(words()).toContain("Following João");
    await press(toPressText("The plan"), { hold: 500 });
    await caughtUp();
    expect(me(page)).toMatchObject({ mode: "viewing", at: { slide: page.ids[0] } });
    expect(me(page)?.sel).toBeUndefined();
    await press("Copy text");
    expect(phone.copied).toEqual(["The plan"]);
  });
});

/** A reader's part of a slide, which isn't a button. */
const toPressText = (name: string) => {
  const el = [...document.querySelectorAll("[role=text]")].find((e) => e.getAttribute("aria-label")?.includes(name));
  if (!(el instanceof HTMLElement)) throw new Error(`no part says ${name}`);
  return el;
};

describe("which slide is in sight", () => {
  const three = [PLAN, QUESTIONS, THANKS];
  const title = () => /Slide (\d+ of \d+)/.exec(words())?.[1];

  test("a finger swipes to the next, the strip goes to any, and the others in the file hear of it", async () => {
    const page = await openDeck(three, { at: 0 });
    expect(title()).toBe("1 of 3");
    await swipeTo(1);
    expect(title()).toBe("2 of 3");
    expect(me(page)?.at).toEqual({ slide: page.ids[1] });
    await press("Slide 3");
    await caughtUp();
    expect(title()).toBe("3 of 3");
    expect(controls()).toContain("Title: Thank you");
    expect(me(page)?.at).toEqual({ slide: page.ids[2] });
  });

  test("the strip says which it is from the start, on the slide one opens", async () => {
    // The line around a small slide goes along with the slides over the strip.
    const ring = () =>
      [...document.querySelectorAll("*")].flatMap((el) => {
        const [moved] = (styleOf(el).transform as { translateX?: number }[] | undefined) ?? [];
        return moved?.translateX === undefined ? [] : [moved.translateX];
      });
    await openDeck(three, { at: 0 });
    const [start] = ring();
    await swipeTo(1);
    const [second] = ring();
    expect(second).toBeGreaterThan(start ?? Number.NaN);
    await openDeck(three, { at: 1 });
    expect(ring()).toEqual([second]);
  });

  test("it stays in sight wherever others move it, and gives its place to its neighbor once taken out", async () => {
    const page = await openDeck(three, { at: 1 });
    page.server.edit(page.id, (doc: Y.Doc) => moveSlide(doc, page.ids[1] ?? "", 2, null));
    await caughtUp();
    expect(title()).toBe("3 of 3");
    page.server.edit(page.id, (doc: Y.Doc) => deleteSlides(doc, [page.ids[1] ?? ""], null));
    await caughtUp();
    expect(title()).toBe("2 of 2");
    expect(controls()).toContain("Title: Thank you");
    expect(phone.back).toBe(0);
    page.server.edit(page.id, (doc: Y.Doc) => deleteSlides(doc, [page.ids[0] ?? "", page.ids[2] ?? ""], null));
    await caughtUp();
    expect(phone.back).toBe(1);
  });

  test("a message about another slide brings it, and so does whoever one follows, until a finger takes over", async () => {
    const page = await openDeck(three, { at: 0 });
    await act(async () => revealOnOpen(page.id, { label: "Slide 2", slide: page.ids[1] ?? "" }));
    // Once the page has slid in.
    await caughtUp(1000);
    expect(title()).toBe("2 of 3");
    const joao = await joaoAt(page, 2);
    await act(async () => setFollowing(page.id, joao));
    await caughtUp();
    expect(title()).toBe("3 of 3");
    expect(words()).toContain("Following João");
    await swipeTo(0);
    await joaoAt(page, 1);
    expect(title()).toBe("1 of 3");
    expect(words()).not.toContain("Following João");
  });

  test("a slide made here is shown at once, after the one it was made from", async () => {
    const page = await openDeck(three, { at: 0 });
    await press("Add");
    await press("New slide");
    await press("Big number");
    await caughtUp();
    expect(title()).toBe("2 of 4");
    await press("More options");
    await press("Duplicate");
    await caughtUp();
    expect(title()).toBe("3 of 5");
    expect(phone.opened).toEqual([]);
    expect(page.ids).toHaveLength(3);
  });

  test("presenting starts from it, and there is nothing to present once every slide is hidden", async () => {
    const page = await openDeck([PLAN, QUESTIONS], { at: 1 });
    await press("Present from here");
    expect(phone.opened).toEqual([{ pathname: "/slides-show/[id]", params: { id: page.id, at: page.ids[1] } }]);
    page.server.edit(page.id, (doc: Y.Doc) => {
      for (const id of page.ids) setHidden(doc, id, true, null);
    });
    await caughtUp();
    expect(words()).toContain("Hidden when presenting");
    expect(pressable("Present from here")).toBeNull();
  });
});

test("the agent is asked about the slide in sight, and about the words of the box in one's hands", async () => {
  const state = seedState();
  const conversation = { channelId: "talk", rootId: "root", count: 0, lastAt: null, participants: [], working: false };
  const page = await openDeck([QUESTIONS, PLAN], { at: 1, state, file: { conversation } });
  await press("Text: Open in May");
  await press("Ask Ada for a change");
  await type("Ask Ada for a change", "In June instead");
  await press("Send");
  expect(asked(state, "chat.post")[0]).toMatchObject([
    page.org,
    "talk",
    { liveRef: { artifactId: page.id, selection: { slide: page.ids[1], text: "Open in May" } } },
  ]);
});
