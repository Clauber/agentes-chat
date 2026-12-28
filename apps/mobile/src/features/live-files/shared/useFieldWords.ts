import { type RefObject, useEffect, useRef, useState } from "react";
import type { TextInputInstance, TextInputProps } from "react-native";
import { os } from "@/ui/Text";
import { useLatest } from "../../shared/parts";
import { followField } from "./field";
import { type Caret, mapCaret, textDiffs, through, typedInto } from "./words";

/** A caret between two letters: nothing is chosen. */
export const caretAt = (at: number): Caret => ({ start: at, end: at });

export interface FieldWords {
  /** For the field. */
  field: Pick<TextInputProps, "selection" | "onSelectionChange" | "onTouchEnd"> & {
    value: string;
    onChangeText: (words: string) => void;
  };
  /** What the person has chosen in the words shown, null until the field told: its caret is at their end. */
  caret: () => Caret | null;
  /** The field shows these words, the person's caret where it was among them or at `to`. */
  give: (words: string, to?: Caret | null) => void;
  /** The field shows the words as they are now, if it shows others. */
  catchUp: () => void;
}

/**
 * A plain field on words that change under it too, by someone else's hand (`useSharedWords`) or by a key of the app's
 * own (a formula's): what is typed goes into the words as they are by then, and those the app gives come with the
 * person's caret where it belongs, whatever their system makes of that (ADR 0339).
 */
export function useFieldWords({
  input,
  read,
  write,
  onGone,
}: {
  /** The field. */
  input: RefObject<TextInputInstance | null>;
  /** The words as they are now, null once what held them is gone. */
  read: () => string | null;
  /** Keeps them. False: none of it is taken. */
  write: (words: string) => boolean;
  /** What held them is gone, someone took it out. */
  onGone?: (() => void) | undefined;
}): FieldWords {
  const [shown, show] = useState<{ value: string; selection?: Caret | undefined }>(() => ({ value: read() ?? "" }));
  const [field] = useState(() => {
    const follows = followField(os === "android");
    follows.comes(shown.value);
    return follows;
  });
  const caret = useRef<Caret | null>(null);
  const over = useRef(false);

  const now = () => field.newest()?.text ?? "";
  const gone = () => {
    if (over.current) return;
    over.current = true;
    onGone?.();
  };
  /** Where the person's caret is in words that aren't the ones shown. */
  const inWords = (words: string) => caret.current && through(caret.current, textDiffs(now(), words));
  const give = useLatest((words: string, to: Caret | null = inWords(words)) => {
    caret.current = to;
    field.takes(words, to ?? caretAt(words.length));
    if (!to || !input.current?.isFocused()) return show({ value: words });
    // In one go with the words: the system would leave it elsewhere.
    field.asks();
    show({ value: words, selection: to });
  });
  /** The field's caret goes where the person's belongs, wherever the system has it. */
  const putBack = () => {
    const back = field.asks();
    if (back) input.current?.setSelection(back.start, back.end);
  };
  // React Native puts back what it was last given to choose at every place the field tells: it is let go of at once.
  const { selection } = shown;
  useEffect(() => {
    if (selection) show(({ value }) => ({ value }));
  }, [selection]);

  return {
    field: {
      ...shown,
      onChangeText: useLatest((next: string) => {
        const words = read();
        if (words === null) return gone();
        const here = inWords(words);
        const into = typedInto(words, here, field.typed(next));
        if (!write(into.words)) return give(words, here);
        const at = caretAt(mapCaret(into.at, textDiffs(into.words, next)));
        caret.current = at;
        field.belongs(() => at);
        show({ value: next });
      }),
      onTouchEnd: useLatest(() => field.taps()),
      onSelectionChange: useLatest(({ nativeEvent }) => {
        const { selection: at, text }: { selection: Caret; text?: string } = nativeEvent;
        const { whose, said } = field.tells(at, text);
        if (whose === "system") return putBack();
        const inAny = (words: string) => (words === said ? at : through(at, textDiffs(said, words)));
        caret.current = inAny(now());
        if (whose === "app") return;
        field.belongs(inAny);
        // Told in words that others are on their way over: there it is somewhere else.
        if (said !== now()) putBack();
      }),
    },
    caret: useLatest(() => caret.current),
    give,
    catchUp: useLatest(() => {
      const words = read();
      if (words === null) gone();
      else if (words !== now()) give(words);
    }),
  };
}
