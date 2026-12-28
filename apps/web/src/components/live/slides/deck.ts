import type { LiveRoom } from "@agenteschat/client";
import { nextFrame, useLiveDocVersion } from "@agenteschat/client";
import { type DeckView, deckReader } from "@agenteschat/live/slides";
import { useEffect, useMemo } from "react";

/** The room's deck, read again where it changed (`deckReader`) and redrawn at most once a frame. */
export function useDeck(room: LiveRoom): DeckView {
  const reader = useMemo(() => deckReader(room.doc), [room.doc]);
  useEffect(() => () => reader.stop(), [reader]);
  const version = useLiveDocVersion(room, nextFrame);
  // `version` is read inside the memo, not only listed: the React Compiler keys a memo on what its body reads and drops
  // a dependency it doesn't, which kept the first deck on screen until a reload.
  return useMemo(() => reader.read(version), [reader, version]);
}
