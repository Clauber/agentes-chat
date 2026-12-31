import type * as Y from "yjs";
import { deckFrame, deckMapOf, slideIdsOf, slideMapOf, slideOrderOf, slidesMapOf, slideView } from "./store";
import type { DeckView, SlideView } from "./types";

export interface DeckReader {
  /** The deck now. `at`: the version of the document it is asked for, which a memo around the read must depend on. */
  read: (at?: number) => DeckView;
  stop: () => void;
}

/**
 * A presentation as plain data for drawing, read again only where it changed (ADR 0196 §2): a slide nobody touched
 * keeps the same `SlideView` object, and the deck its fonts while they are the same, so a slide's picture isn't drawn
 * again while an agent writes one further down, and a long deck stays quick to edit. It follows the document from its
 * first read, until `stop`.
 */
export function deckReader(doc: Y.Doc): DeckReader {
  const slides = slidesMapOf(doc);
  const order = slideOrderOf(doc);
  const deck = deckMapOf(doc);
  const kept = new Map<string, SlideView>();
  let frame: ReturnType<typeof deckFrame> | null = null;
  let last: DeckView | null = null;
  let follows = false;

  const touched = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    for (const event of events) {
      // On the slides' own map its keys are the slides put in or taken out. Inside a slide, its id starts the path.
      const ids = event.target === slides ? (event as Y.YMapEvent<unknown>).keysChanged : [event.path[0]];
      for (const id of ids) if (typeof id === "string") kept.delete(id);
    }
    last = null;
  };
  const moved = () => {
    last = null;
  };
  const reframed = () => {
    frame = last = null;
  };

  return {
    read: () => {
      if (!follows) {
        follows = true;
        kept.clear();
        reframed();
        slides.observeDeep(touched);
        order.observe(moved);
        deck.observe(reframed);
      }
      if (last) return last;
      const ids = slideIdsOf(doc);
      const views: SlideView[] = [];
      for (const [index, id] of ids.entries()) {
        const map = slideMapOf(doc, id);
        const known = kept.get(id) ?? (map && slideView(id, index, map));
        if (!known) continue;
        const view = known.index === index ? known : { ...known, index };
        kept.set(id, view);
        views.push(view);
      }
      frame ??= deckFrame(doc);
      last = { ...frame, slides: views };
      return last;
    },
    stop: () => {
      if (!follows) return;
      follows = false;
      slides.unobserveDeep(touched);
      order.unobserve(moved);
      deck.unobserve(reframed);
    },
  };
}
