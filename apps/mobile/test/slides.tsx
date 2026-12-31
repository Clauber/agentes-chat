/**
 * A presentation on the phone (ADR 0196 §9, ADR 0339), drawn on a live server with the other people and agents in it,
 * for the tests that go through its slides and write on them. A file that imports it follows `render.tsx`'s rules.
 */
import { expect, test } from "bun:test";
import { initLiveDoc, type PeerState } from "@agenteschat/live";
import {
  addSlide,
  deleteSlides,
  type ElementView,
  readSlide,
  type SlideLayout,
  setNotes,
  slideIdsOf,
  updateElement,
} from "@agenteschat/live/slides";
import * as Y from "yjs";
import { act } from "../../../packages/ui/node_modules/@testing-library/react";
import "./library";
import { caughtUp, hand, openLive } from "./live";
import { animate, given, lag, phone, Stacked } from "./native";
import { field, press } from "./render";

const { SlidesScreen } = await import("../src/features/live-files/slides/SlidesScreen");
const { default: SlidesRoute } = await import("../app/(app)/(main)/slides/[id]");
const { boxWords, notesOf } = await import("../src/features/live-files/slides/edits");

type Made = { layout?: SlideLayout; title?: string; body?: string; notes?: string };

/**
 * A presentation with these slides open on the phone, over all of them or on the page of one (`at`), a slide opened from
 * there covering it as a push does. `also` changes it before anyone opens it.
 */
export async function openDeck(
  slides: Made[],
  {
    at,
    also,
    ...options
  }: { at?: number; also?: (doc: Y.Doc, ids: string[]) => void } & Parameters<typeof openLive>[2] = {},
) {
  const made = new Y.Doc();
  initLiveDoc(made, "slides", {});
  deleteSlides(made, slideIdsOf(made), null);
  const ids = slides.map(({ layout = "title-body", ...words }) => addSlide(made, { layout, ...words }, null));
  also?.(made, ids);
  const update = Y.encodeStateAsUpdate(made);
  const first = (id: string) => <SlidesScreen id={id} slide={ids[at ?? -1] ?? null} />;
  const page = await openLive(
    "slides",
    (id) => <Stacked first={first(id)} screens={{ "/slides/[id]": SlidesRoute }} />,
    {
      init: (doc) => Y.applyUpdate(doc, update),
      ...options,
    },
  );
  // The first frame, from which what moves is told.
  animate();
  return { ...page, ids };
}
type Deck = Awaited<ReturnType<typeof openDeck>>;

/** The parts of a slide as the server holds them, the one under all the others first. */
export const parts = (page: Deck, slide = 0) => readSlide(page.doc(), page.ids[slide] ?? "")?.elements ?? [];
/** Its box of this role ("title", "body"). */
export function box(page: Deck, role: string, slide = 0): ElementView {
  const found = parts(page, slide).find((el) => el.role === role);
  if (!found) throw new Error(`no ${role} on the slide`);
  return found;
}
export const says = (page: Deck, role: string, slide = 0) =>
  boxWords(page.doc(), page.ids[slide] ?? "", box(page, role, slide).id);
export const notes = (page: Deck, slide = 0) => notesOf(page.doc(), page.ids[slide] ?? "");
/** Someone else writes a box's words anew. */
export const writes = (page: Deck, role: string, words: string, slide = 0) =>
  page.server.edit(page.id, (doc: Y.Doc) => {
    const { id } = box(page, role, slide);
    updateElement(doc, page.ids[slide] ?? "", id, { text: [{ runs: [{ text: words }] }] }, null);
  });
/** What the phone says of where I am, as the others in the file hear it. */
export const me = (page: Deck) =>
  [...page.server.file(page.id).peers.values()]
    .map(({ state }) => state as PeerState | null)
    .find((state) => state?.user.id === "u-walter");
export const JOAO = { kind: "person", id: "u-joao" } as const;
/** João comes to this slide, and is told apart from anyone else of that name by what this answers. */
export async function joaoAt(page: Deck, slide: number): Promise<number> {
  await page.here(JOAO, { mode: "viewing", at: { slide: page.ids[slide] ?? "" } });
  const [client] =
    [...page.server.file(page.id).peers].find(([, { state }]) => (state as PeerState | null)?.user.id === JOAO.id) ??
    [];
  if (client === undefined) throw new Error("João isn't in the file");
  return client;
}

/** The slides side by side tell where they go, whoever moves them: a finger, or the app by itself. */
const goes = (el: Element, x: number) => {
  const slides = given.get(el);
  if (!slides?.pagingEnabled) return;
  slides.onScroll({ nativeEvent: { contentOffset: { x, y: 0 } } });
  animate();
};
const { scrollTo } = HTMLElement.prototype;
HTMLElement.prototype.scrollTo = function scrollsTo(this: HTMLElement, to?: unknown) {
  goes(this, (to as { x?: number } | undefined)?.x ?? 0);
  Reflect.apply(scrollTo, this, [to]);
};
/** A finger swipes the slides to this one, the first being 0. */
export async function swipeTo(slide: number) {
  const stage = [...document.querySelectorAll("*")].find((el) => given.get(el)?.pagingEnabled);
  if (!stage) throw new Error("no slides to swipe");
  await act(async () => {
    given.get(stage)?.onScrollBeginDrag?.({});
    goes(stage, slide * phone.width);
  });
  await caughtUp();
}

/** Past the pause after which what others wrote shows in the words one writes, however late it reaches the field. */
async function paused() {
  await caughtUp(1300);
  await caughtUp(lag.ms * 3);
}

/**
 * What several people write at once in the same plain words (a box, the notes) is all kept, and the caret stays the
 * person's own. Each system's field moves it by itself as the words change (`MarkedInput`, native.tsx), so both run
 * these.
 */
export function wordsStay() {
  test("what someone else writes in the box one writes in is kept, and shows once one pauses", async () => {
    const page = await openDeck([{ title: "The plan" }], { at: 0 });
    await press("Title: The plan");
    await hand.choose(3);
    await hand.type(" big");
    writes(page, "title", "The big plan for May");
    await caughtUp();
    // Not while one types: the words under one's fingers stay still.
    expect(hand.shown).toBe("The big| plan");
    await hand.type(" new");
    expect(hand.shown).toBe("The big new| plan");
    await caughtUp();
    expect(says(page, "title")).toBe("The big new plan for May");
    await paused();
    expect(hand.shown).toBe("The big new| plan for May");
    // And at once while one only reads them.
    writes(page, "title", "Team: The big new plan for May");
    await caughtUp();
    expect(hand.shown).toBe("Team: The big new| plan for May");
    await hand.type("er");
    await caughtUp();
    expect(says(page, "title")).toBe("Team: The big newer plan for May");
  });

  test("the notes too, however late the phone hears of a letter", async () => {
    const page = await openDeck([{ title: "The plan", notes: "Open with the date." }], { at: 0 });
    await act(async () => field("Speaker notes").focus());
    await hand.choose(9);
    lag.ms = 20;
    for (const text of ["Smile. Open with the date.", "Smile. Open with the date. Then pause."])
      page.server.edit(page.id, (doc: Y.Doc) => setNotes(doc, page.ids[0] ?? "", text, null));
    await hand.type(" slowly,");
    await caughtUp();
    expect(notes(page)).toBe("Smile. Open with slowly, the date. Then pause.");
    await paused();
    expect(hand.shown).toBe("Smile. Open with slowly,| the date. Then pause.");
    expect(phone).toMatchObject({ letGo: 0, unheard: 0, ahead: 0 });
  });
}
