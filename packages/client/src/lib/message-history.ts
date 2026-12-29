import { type DiffLine, diffWords } from "@agenteschat/ui/diff";
import { plainInline } from "./markdown";

/** Unchanged words longer than this fold to those beside each change, the rest one press away. */
const FOLD_OVER = 600;
const FOLD_KEEPS = 160;

/** A change in a long text, without the long stretches it left as they were. Null: short enough to read whole. */
export function foldedChange(lines: DiffLine[]): DiffLine[] | null {
  if (lines.length < 2 || !lines.some((l) => l.kind === "same" && l.text.length > FOLD_OVER)) return null;
  return lines.map((l, i) => {
    if (l.kind !== "same" || l.text.length <= FOLD_OVER) return l;
    const start = i === 0 ? "" : l.text.slice(0, FOLD_KEEPS).replace(/\S*$/, "");
    const end = i === lines.length - 1 ? "" : l.text.slice(-FOLD_KEEPS).replace(/^\S*/, "");
    return { kind: "same", text: `${start}…${end}` };
  });
}

/** A version's words as they read, without the marks of bold or a link; code as it was typed. */
const asRead = (text: string) => (text.includes("```") ? text : plainInline(text));

/**
 * A version's words, marked with what it changed from the one before (`before` null: the first, nothing to compare).
 * One that touched only the marks (a link's address) shows them as typed.
 */
export function versionLines(before: string | null, text: string): DiffLine[] {
  const now = asRead(text);
  if (before === null) return [{ kind: "same", text: now }];
  const was = asRead(before);
  return was === now ? diffWords(before, text) : diffWords(was, now);
}
