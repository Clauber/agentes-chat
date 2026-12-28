import type { Approval } from "@agenteschat/client";
import { useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { DECISION_STAYS } from "@/ui";
import { decidedJustNow } from "../approvals/logic";
import { useRowMeId } from "../chat/row-data";
import { steadyCards, type WaitingOne } from "./waiting-cards";

/**
 * The cards to draw for what waits now (`next`), standing still under the finger (`steadyCards`). A request decided here
 * is gone from what waits at once, and its card stays until its key has said how it went. `afresh`: they take the
 * list's own order again, as when the place is left or read again. `known`: the requests, decided ones too.
 */
export function useWaitingCards(
  next: readonly WaitingOne[],
  known: ReadonlyMap<string, Approval>,
  afresh: boolean,
): readonly WaitingOne[] {
  const meId = useRowMeId();
  const [, drawAgain] = useReducer((n: number) => n + 1, 0);
  const drawn = useRef<readonly WaitingOne[]>([]);
  const decided = useRef<ReadonlyMap<string, number>>(new Map());
  const now = Date.now();
  // When each one that only stays was first seen decided, by this phone's clock: the server writes its own on it.
  const since = new Map<string, number>();
  const cards = steadyCards(afresh ? [] : drawn.current, next, (one) => {
    const approval = one.approval && known.get(one.approval.id);
    if (!approval || !decidedJustNow(approval, meId)) return null;
    const at = decided.current.get(one.key) ?? now;
    if (now - at >= DECISION_STAYS) return null;
    since.set(one.key, at);
    return { ...one, approval };
  });
  useLayoutEffect(() => {
    drawn.current = cards;
    decided.current = since;
  });
  useEffect(() => {
    if (since.size === 0) return;
    const timer = setTimeout(drawAgain, Math.max(0, Math.min(...since.values()) + DECISION_STAYS - Date.now()));
    return () => clearTimeout(timer);
  });
  return cards;
}
