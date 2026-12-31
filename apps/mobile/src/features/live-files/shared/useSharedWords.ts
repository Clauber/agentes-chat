import { LOCAL } from "@agenteschat/live";
import { type RefObject, useEffect, useRef } from "react";
import type { TextInputInstance } from "react-native";
import type * as Y from "yjs";
import { useLatest } from "../../shared/parts";
import { type FieldWords, useFieldWords } from "./useFieldWords";

/** After this long without a keystroke, what others wrote meanwhile shows in the field. */
const QUIET_MS = 1200;

/**
 * A plain field on words that more than one person may write at once (a slide's box, its notes): what is typed goes into
 * the file as it is typed, among whatever the others wrote there since the field last showed it, so nobody's letters
 * are lost. What they write shows once the person pauses, around their own caret. Give what it answers to the field.
 */
export function useSharedWords({
  doc,
  read,
  ...words
}: {
  doc: Y.Doc;
  /** The field. */
  input: RefObject<TextInputInstance | null>;
  /** The words as the file has them now, null once what held them is gone. */
  read: () => string | null;
  /** Puts them in the file. False: it takes none of it. */
  write: (words: string) => boolean;
  /** What held them is gone, someone took it out. */
  onGone?: (() => void) | undefined;
}): FieldWords["field"] {
  const { field, catchUp } = useFieldWords({ read, ...words });
  const typedAt = useRef(Number.NEGATIVE_INFINITY);
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const heard = useLatest((_update: Uint8Array, origin: unknown) => {
    if (origin === LOCAL) return;
    if (Date.now() - typedAt.current >= QUIET_MS || read() === null) catchUp();
  });
  useEffect(() => {
    doc.on("update", heard);
    return () => {
      doc.off("update", heard);
      clearTimeout(pause.current);
    };
  }, [doc, heard]);
  return {
    ...field,
    onChangeText: useLatest((next: string) => {
      typedAt.current = Date.now();
      clearTimeout(pause.current);
      pause.current = setTimeout(catchUp, QUIET_MS);
      field.onChangeText(next);
    }),
  };
}
