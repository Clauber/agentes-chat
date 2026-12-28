import { type LiveRoom, nextFrame, useLiveDocVersion } from "@agenteschat/client";
import { type DeckView, deckReader } from "@agenteschat/live/slides";
import { useEffect, useMemo } from "react";
import * as Y from "yjs";

/** What the screen reads until the file is here: a deck with no slides. */
const NOWHERE = new Y.Doc();

/**
 * A presentation as plain data (ADR 0196 §2), read again where it changed (`deckReader`) and once a frame at most:
 * whatever anyone (an agent writing ten slides) does in a burst redraws the screen once a frame, and only the slides it
 * touched.
 */
export function useDeck(room: LiveRoom | null): DeckView {
  const doc = room?.doc ?? NOWHERE;
  const reader = useMemo(() => deckReader(doc), [doc]);
  useEffect(() => reader.stop, [reader]);
  const version = useLiveDocVersion(room, nextFrame);
  return useMemo(() => reader.read(version), [reader, version]);
}
