import { describe, expect, test } from "bun:test";
import { deckTheme, deleteSlides, readSlide, setHidden, slideIdsOf } from "@agenteschat/live/slides";
import type * as Y from "yjs";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { caughtUp } from "../live";
import { leaveMenu } from "../native";
import { controls, on, phone, press, swipeBack, words } from "../render";
import { JOAO, joaoAt, me, openDeck } from "../slides";

const { revealOnOpen } = await import("../../src/features/live-files/talk/store");

const PLAN = { title: "The plan", body: "Open in May" };
const QUESTIONS = { layout: "title-only", title: "Questions" } as const;
const THANKS = { layout: "title-only", title: "Thank you" } as const;
const three = [PLAN, QUESTIONS, THANKS];
const secondHidden = { also: (doc: Y.Doc, [, second = ""]: string[]) => setHidden(doc, second, true, null) };

type Deck = Awaited<ReturnType<typeof openDeck>>;
/** The slides as the server holds them, by what each begins with. */
const saved = ({ doc }: Deck) =>
  slideIdsOf(doc()).map((id) => {
    const [first] = readSlide(doc(), id)?.elements ?? [];
    return first?.text?.[0]?.runs.map(({ text }) => text).join("") ?? "";
  });
const others = (page: Deck, change: (doc: Y.Doc) => void) => page.server.edit(page.id, change);

describe("the slides of a presentation", () => {
  test("each says which it is and how it begins, and a tap opens it", async () => {
    const page = await openDeck(three, secondHidden);
    expect(controls()).toEqual([
      "Present",
      "Slide 1, The plan",
      "Slide 2, hidden, Questions",
      "Slide 3, Thank you",
      "New slide",
      "Share",
      "More options",
      "Ask Ada for a change",
    ]);
    await press("Present");
    await press("Slide 3");
    expect(phone.opened).toEqual([
      { pathname: "/slides-show/[id]", params: { id: page.id } },
      { pathname: "/slides/[id]", params: { id: page.id, slide: page.ids[2] } },
    ]);
  });

  test("a hold says what may be done to one, by its place and by who holds it", async () => {
    const menu = async (name: string) => {
      await press(name, { hold: 500 });
      const said = controls();
      await act(async () => leaveMenu());
      return said;
    };
    await openDeck(three, secondHidden);
    expect(await menu("Slide 1")).toEqual([
      "Ask Ada for a change",
      "Present from here",
      "New slide",
      "Duplicate",
      "Move down",
      "Hide when presenting",
      "Delete slide",
    ]);
    const hidden = await menu("Slide 2, hidden");
    expect(hidden).toEqual(expect.arrayContaining(["Move up", "Move down", "Show when presenting"]));
    expect(hidden).not.toContain("Present from here");
    expect(await menu("Slide 3")).not.toContain("Move down");
  });

  test("who only reads it presents it, and changes nothing", async () => {
    await openDeck(three, { mode: "view" });
    expect(controls()).not.toContain("New slide");
    await press("Slide 1", { hold: 500 });
    expect(controls()).toEqual(["Ask Ada", "Present from here"]);
  });

  test("one moves from where it is by then, whatever others did while its menu was up", async () => {
    const page = await openDeck(three);
    await press("Slide 3", { hold: 500 });
    others(page, (doc) => deleteSlides(doc, [page.ids[0] ?? ""], null));
    await caughtUp();
    await press("Move up");
    await caughtUp();
    expect(saved(page)).toEqual(["Thank you", "Questions"]);
  });

  test("a new one takes the layout picked, after the one it was asked from, and opens", async () => {
    const page = await openDeck(three);
    await press("Slide 1", { hold: 500 });
    await press("New slide");
    await press("Section");
    await caughtUp();
    const [, made] = slideIdsOf(page.doc());
    expect(readSlide(page.doc(), made ?? "")?.layout).toBe("section");
    expect(phone.opened).toEqual([{ pathname: "/slides/[id]", params: { id: page.id, slide: made } }]);
    expect(on().queryByRole("dialog")).toBeNull();
    await swipeBack();
    // From under them all, it is the last one.
    await press("New slide");
    await press("Blank");
    await caughtUp();
    expect(saved(page)).toHaveLength(5);
    expect(readSlide(page.doc(), slideIdsOf(page.doc()).at(-1) ?? "")?.layout).toBe("blank");
  });

  test("one goes only once that is sure, and undo brings it back", async () => {
    const page = await openDeck(three);
    await press("Slide 2", { hold: 500 });
    await press("Delete slide");
    expect(on().getByRole("alertdialog", { name: "Delete slide 2?" })).toBeTruthy();
    await press("Cancel");
    await caughtUp();
    expect(saved(page)).toHaveLength(3);
    await press("Slide 2", { hold: 500 });
    await press("Delete slide");
    await press("Delete slide");
    await caughtUp();
    expect(saved(page)).toEqual(["The plan", "Thank you"]);
    await press("More options");
    await press("Undo");
    await caughtUp();
    expect(saved(page)).toEqual(["The plan", "Questions", "Thank you"]);
  });

  test("a theme is worn at once, and its tray stays to try another", async () => {
    const page = await openDeck(three);
    await press("More options");
    await press("Theme");
    await press("Night");
    await caughtUp();
    expect(deckTheme(page.doc())).toBe("night");
    await press("Forest");
    await caughtUp();
    expect(deckTheme(page.doc())).toBe("forest");
    expect(on().getByRole("radio", { name: "Forest", checked: true })).toBeTruthy();
  });

  test("one with no slides says so, and who may change it puts the first", async () => {
    const page = await openDeck([]);
    expect(words()).toContain("No slides yet");
    expect(controls()).not.toContain("Present");
    await press("Add slide");
    await press("Title");
    await caughtUp();
    expect(saved(page)).toHaveLength(1);
  });

  test("one that is gone says so", async () => {
    const page = await openDeck(three);
    page.server.closeSockets(page.id, 4404);
    await caughtUp();
    expect(controls()).toEqual(["Back to the Drive"]);
  });
});

describe("everyone else in it", () => {
  test("whoever is on a slide is said under it, and one who presents can be followed", async () => {
    const page = await openDeck(three);
    const joao = await joaoAt(page, 1);
    expect(on().getAllByLabelText("João is here")).toHaveLength(1);
    // Among those in the file too, which leads to that slide.
    await press("João is here, Follow");
    await caughtUp();
    expect(phone.rows).toEqual([1]);
    await press("Stop");
    await page.here(JOAO, {
      mode: "viewing",
      at: { slide: page.ids[1] ?? "" },
      presenting: { slide: page.ids[1] ?? "", since: 1 },
    });
    await press("Follow");
    expect(phone.opened).toEqual([{ pathname: "/slides-show/[id]", params: { id: page.id, follow: String(joao) } }]);
  });

  test("they hear that this person is over all of the slides again once back from one", async () => {
    const page = await openDeck(three);
    await press("Slide 2");
    await caughtUp();
    expect(me(page)?.at).toEqual({ slide: page.ids[1] });
    await swipeBack();
    await caughtUp();
    expect(controls()).toContain("Slide 2, Questions");
    expect(me(page)?.at).toBeUndefined();
  });

  test("a message about a slide brings it in sight, once the page has slid in", async () => {
    const page = await openDeck(three);
    await act(async () => revealOnOpen(page.id, { label: "Slide 3", slide: page.ids[2] ?? "" }));
    await caughtUp(1000);
    expect(phone.rows).toEqual([2]);
  });
});
