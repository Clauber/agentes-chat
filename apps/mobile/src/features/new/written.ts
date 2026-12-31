import type { EventFields } from "@agenteschat/client/lib/calendar-form";
import { drafts } from "@/lib/drafts";
import type { RoutineDraft } from "../routines/logic";
import { type Begun, NO_PICKS, type Picked, type TaskWritten, type WriteKind } from "./write";

/** The words half written, one of each kind in a workspace, kept as a conversation's are; what was picked, till then. */
const keyOf = (kind: WriteKind, orgId: string) => `new:${kind}:${orgId}`;
const picks = new Map<string, Pick<Begun, "words" | "picked">>();

export function leftOf(kind: WriteKind, orgId: string): Pick<Begun, "words" | "picked"> {
  const key = keyOf(kind, orgId);
  const words = drafts.get(key);
  const left = picks.get(key);
  return { words, picked: words && left?.words === words ? left.picked : NO_PICKS };
}

/** Kept until it is made, or its words are taken out. */
export function leave(kind: WriteKind, orgId: string, words = "", picked: Picked = NO_PICKS) {
  const key = keyOf(kind, orgId);
  drafts.set(key, words);
  picks.set(key, { words, picked });
}

/** What each kind of thing is, whole: as its form holds it. */
interface Whole {
  task: TaskWritten;
  event: EventFields;
  routine: RoutineDraft;
}

let last: { id: string; kind: WriteKind; what: Whole[WriteKind] } | null = null;
let count = 0;

/** What was begun in one line, kept for the form that opens next: the word its address names it by (`?written=`). */
export function handWhole<K extends WriteKind>(kind: K, what: Whole[K]): string {
  count += 1;
  last = { id: String(count), kind, what };
  return last.id;
}

/** What the form at this address goes on with; null for one that starts by itself. */
export const wholeOf = <K extends WriteKind>(kind: K, id: string | undefined): Whole[K] | null =>
  last && last.id === id && last.kind === kind ? (last.what as Whole[K]) : null;
