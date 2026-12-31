import type { Artifact, LivePresent } from "@agenteschat/client";

/**
 * The strip over the Drive (ADR 0339): its last files, whatever folder they are in, each as its own page. Pure: which
 * ones, in which order, and what stays put while someone looks.
 */

/** At most this many: past them there is the list. */
export const STRIP_MOST = 8;
/** With fewer files than this the list right under it already shows them all: no strip. */
export const STRIP_LEAST = 4;

/** An agent has the file open to change it now. */
export const agentWrites = (present: readonly LivePresent[] | undefined): boolean =>
  Boolean(present?.some((one) => one.kind === "agent" && one.mode === "editing"));

/**
 * The strip's files. Told afresh (`drawn` null), the file someone asked to see comes first, then what an agent is
 * writing now, then the latest. While someone looks nothing under their finger moves: the ones drawn keep their
 * places, each at its latest version, one that is gone leaves, and what is new stands after them while there is room.
 */
export function stripFiles({
  files,
  writes,
  first,
  drawn,
}: {
  /** The Drive's last files, the latest first: `STRIP_MOST` of them, fewer only when there are no more. */
  files: readonly Artifact[];
  writes: (id: string) => boolean;
  /** The file someone came here to see. */
  first: Artifact | null;
  /** What the strip draws now; null: nobody is looking, or they asked for it afresh. */
  drawn: readonly Artifact[] | null;
}): readonly Artifact[] {
  const others = files.filter((file) => file.id !== first?.id);
  const now = [
    ...(first ? [files.find((file) => file.id === first.id) ?? first] : []),
    ...others.filter((file) => writes(file.id)),
    ...others.filter((file) => !writes(file.id)),
  ].slice(0, STRIP_MOST);
  if (drawn === null) return first || now.length >= STRIP_LEAST ? now : [];
  // It never comes in under someone who is reading the list.
  if (drawn.length === 0) return drawn;
  const last = files.at(-1);
  const kept = drawn.flatMap((was) => {
    const is = files.find((file) => file.id === was.id);
    if (is) return [is];
    // Not among the last ones anymore: older than all of them, or else gone.
    const older = files.length >= STRIP_MOST && last !== undefined && was.updatedAt <= last.updatedAt;
    return older || was.id === first?.id ? [was] : [];
  });
  const news = now.filter((file) => !kept.some((one) => one.id === file.id));
  return [...kept, ...news.slice(0, Math.max(0, STRIP_MOST - kept.length))];
}
