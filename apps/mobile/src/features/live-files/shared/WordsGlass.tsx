import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, type TextInputInstance } from "react-native";
import type * as Y from "yjs";
import { DOCK, type DockShape } from "@/ui";
import { FIELD_COLUMNS } from "@/ui/Composer";
import { ASK_FACE } from "../../shared/AskGlass";
import { FIELD_LEAST, GlassField } from "../../shared/GlassField";
import { AskFace, type GlassAsk, GlassDone } from "./GlassTools";
import { useSharedWords } from "./useSharedWords";

/** The glass at a file's foot while it holds `content`, a `WordsGlass` that is `height` tall. */
export const wordsShape = (height: number, content: ReactNode): DockShape => ({
  key: "words",
  height: Math.max(FIELD_LEAST, height),
  side: DOCK.keys.side,
  content,
});

/**
 * The glass as the place to write what one thing in the file says (a slide's box, a canvas's note), over the keyboard
 * and with that thing still in sight (ADR 0339): each letter goes into the file as it is typed (`useSharedWords`), so
 * the ✓ only ends it, as the keyboard going does. The file's agent, at its start, is asked about that very thing. Give
 * it a `key` for each thing: from one to another, the keyboard stays.
 */
export function WordsGlass({
  doc,
  read,
  write,
  hint,
  label,
  ask,
  onHeight,
  onClose,
  onGone,
}: {
  doc: Y.Doc;
  /** What it says now, null once it is gone (`onGone`). */
  read: () => string | null;
  /** False: the file takes none of it. */
  write: (words: string) => boolean;
  /** What stands in it while it is empty. */
  hint: string;
  /** What it is, for a screen reader. */
  label: string;
  ask: GlassAsk | null;
  onHeight: (height: number) => void;
  onClose: () => void;
  onGone: () => void;
}) {
  const { t } = useTranslation();
  const input = useRef<TextInputInstance | null>(null);
  const words = useSharedWords({ doc, input, read, write, onGone });
  return (
    <GlassField
      {...words}
      input={input}
      hint={hint}
      label={label}
      onHeight={onHeight}
      onClose={onClose}
      start={ask ? <AskFace {...ask} size={ASK_FACE} reach={FIELD_COLUMNS.inset} /> : null}
      end={<GlassDone size={FIELD_COLUMNS.button} label={t("mobile.common.done")} onPress={() => Keyboard.dismiss()} />}
    />
  );
}
