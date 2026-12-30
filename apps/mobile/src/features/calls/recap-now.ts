import type { CallRecapCard } from "@agenteschat/client";
import { recapStepsLeft } from "@agenteschat/client/lib/call-card";
import type { StepDraft } from "@agenteschat/client/lib/recap-tasks";
import { useCallback, useSyncExternalStore } from "react";

/**
 * What the parts of a call's recap share, by the call, while the app runs: its card in the conversation, the choice of
 * its tasks and its whole page are drawn apart (a sheet's content is set once when it opens), so they read the same
 * recap and the same choices here.
 */
function byCall<T>() {
  const held = new Map<string, T>();
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    get: (callId: string) => held.get(callId),
    set(callId: string, value: T) {
      if (held.get(callId) === value) return;
      held.set(callId, value);
      for (const listener of listeners) listener();
    },
    use: (callId: string) => useSyncExternalStore(subscribe, () => held.get(callId)),
  };
}

const recaps = byCall<CallRecapCard>();
/** The recap as it is now: told by the event or the answer that changed it. */
export const keepRecap = (card: CallRecapCard) => recaps.set(card.callId, card);

const drawn = new WeakSet<object>();
/**
 * The recap a row of the conversation holds, `meta` being its message's. Each is told once: a row drawn again may hold
 * an older recap than the one heard since, as no cache update reaches a page of older messages.
 */
export function keepDrawnRecap(meta: object, card: CallRecapCard) {
  if (drawn.has(meta)) return;
  drawn.add(meta);
  keepRecap(card);
}

/** The newest a recap is known as; undefined for one no conversation showed. */
export const useRecap = recaps.use;

/** What is chosen of a recap's steps, by step. */
export interface StepChoice {
  /** Picked to become tasks. */
  on: readonly string[];
  /** Written over what they propose. */
  edits: Readonly<Record<string, Partial<StepDraft>>>;
  /** Why the last press made no task of one. */
  why: Readonly<Record<string, string>>;
  /** The agents picked for steps whose request got no answer: made or not, nobody asked them to start. */
  unasked: Readonly<Record<string, string>>;
}

const NOTHING: StepChoice = { on: [], edits: {}, why: {}, unasked: {} };
const choices = byCall<StepChoice>();

/** The choice starts again from what was left on it, without the steps that have their task by now. */
export function beginChoice(card: CallRecapCard) {
  keepRecap(card);
  const was = choices.get(card.callId);
  if (!was) return;
  const left = new Set(recapStepsLeft(card).map((step) => step.id));
  choices.set(card.callId, {
    ...was,
    on: was.on.filter((id) => left.has(id)),
    edits: Object.fromEntries(Object.entries(was.edits).filter(([id]) => left.has(id))),
    why: {},
  });
}

export function useStepChoice(callId: string) {
  const choice = choices.use(callId) ?? NOTHING;
  // From the choice as it is now: two keystrokes before a redraw both count.
  const change = useCallback(
    (next: (was: StepChoice) => Partial<StepChoice>) => {
      const was = choices.get(callId) ?? NOTHING;
      choices.set(callId, { ...was, ...next(was) });
    },
    [callId],
  );
  return [choice, change] as const;
}
