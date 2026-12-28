import type { RefObject } from "react";
import type { HostInstance } from "react-native";
import type { DrawnLine } from "./page";

/** What says where a block of a document's page is on the screen, each read as it is asked for. */
export interface BlockPlace {
  /** The block with the room over it, which is its own. */
  row: RefObject<HostInstance | null>;
  /** What is chosen of it: its words' own box, or its card, its picture, its table. */
  spot: RefObject<HostInstance | null>;
  /** Its words' lines in that box, as they were drawn. */
  lines: RefObject<readonly DrawnLine[]>;
}

/** A box in the points of a view around it. */
export interface PlacedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a view is within `around`, by the layout and not by how far the page is scrolled. Null: it isn't drawn. */
export function boxIn(view: HostInstance | null | undefined, around: HostInstance | null): PlacedBox | null {
  const told: PlacedBox[] = [];
  if (around) view?.measureLayout(around, (x, y, width, height) => told.push({ x, y, width, height }));
  return told[0] ?? null;
}

export type Places = ReturnType<typeof createPlaces>;

/**
 * Where the blocks drawn on a document's page are (ADR 0339), by their names: for the page to go to one, for a finger
 * that chooses to find what it is on, and for the round handles, which hear when one of them is drawn anew.
 */
export function createPlaces() {
  const places = new Map<string, BlockPlace>();
  const heard = new Set<() => void>();
  let version = 0;
  const drawn = () => {
    version += 1;
    for (const tell of [...heard]) tell();
  };
  return {
    get: (id: string) => places.get(id),
    /** A block came to the page. Gives what takes it off again. */
    put: (id: string, place: BlockPlace) => {
      places.set(id, place);
      drawn();
      return () => {
        if (places.get(id) !== place) return;
        places.delete(id);
        drawn();
      };
    },
    /** A block stands somewhere else, or its words fell on other lines. */
    drawn,
    subscribe: (tell: () => void) => {
      heard.add(tell);
      return () => void heard.delete(tell);
    },
    version: () => version,
  };
}
