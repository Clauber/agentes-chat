import type { EntryState } from "@agenteschat/client/lib/agent-computer";
import { whenAt } from "@agenteschat/client/lib/format";
import type { TFunction } from "i18next";

/**
 * An agent's computer on its page, as plain values: what stands in its frame, what the words under it say, and what a
 * press opens. The card is a drawing of these.
 */

/** What stands in the computer's frame. */
export type ComputerFrame =
  /** What the agent has open while it works: its screen, or a drawing of what is in its hands. */
  | "work"
  /** The last picture of its screen. */
  | "picture"
  /** Nothing of it to show: the agent's own night. */
  | "night"
  /** The computer itself, while it is being made ready. */
  | "portrait";

export interface ComputerShown {
  frame: ComputerFrame;
  /** It doesn't answer now: what its frame shows is from before. */
  away: boolean;
  /** In its night the agent sleeps. Awake, somebody is on its computer or was asked to be. */
  asleep: boolean;
  /** What the words under the frame say: the agent's work, the computer's own state, or that it sleeps. */
  says: "work" | "state" | "asleep";
  /** What the frame shows is happening on its computer now. */
  live: boolean;
  /** The frame opens the computer. Else the work isn't on one, and the card opens the work. */
  computer: boolean;
}

type Kind = EntryState["kind"];

/** Somebody is on the computer, or was asked to be. */
const PEOPLE: ReadonlySet<Kind> = new Set(["needsYou", "needsOther", "you", "other"]);
const COMING: ReadonlySet<Kind> = new Set(["preparing", "waiting", "problem"]);

/**
 * How the card stands. What people do on the computer, and its hold, are said before what the agent is on; past those
 * its work comes first, wherever it does it. A screen somebody else holds is theirs: no picture of it.
 */
export function computerShown({
  state: { kind },
  shows,
  standby,
  picture,
  work,
}: {
  state: EntryState;
  /** Its screen, or its browser's page, can be shown now. */
  shows: boolean;
  /** Asleep in standby: what it last showed is from before it slept. */
  standby: boolean;
  /** There is a last picture of it. */
  picture: boolean;
  /** What the agent is on, or was a moment ago. */
  work: { on: boolean } | null;
}): ComputerShown {
  const people = PEOPLE.has(kind);
  if (work && !people && kind !== "held")
    return { frame: "work", away: false, asleep: false, says: "work", live: work.on && shows, computer: shows };
  const rests = kind === "available";
  const frame = COMING.has(kind)
    ? "portrait"
    : picture && kind !== "other" && !(rests && standby)
      ? "picture"
      : "night";
  return {
    frame,
    away: kind === "offline" || kind === "moving",
    asleep: !people && kind !== "working",
    says: rests && frame === "night" ? "asleep" : "state",
    live: false,
    computer: true,
  };
}

/**
 * The line under a computer nobody works on, and at its end when the agent last worked (`activeAt`, null when it never
 * has). A state that isn't at rest says its own time.
 */
export function restWords(
  t: TFunction,
  locale: string,
  {
    shown,
    rests,
    line,
    activeAt,
    now,
  }: {
    shown: Pick<ComputerShown, "says">;
    rests: boolean;
    /** The state in words (`entryLine`). */
    line: string;
    activeAt: string | null;
    now: Date;
  },
): { line: string; when: string | null } {
  const justNow = activeAt !== null && now.getTime() - Date.parse(activeAt) < 60_000;
  const last = justNow
    ? t("agentComputer.pictureNow")
    : activeAt && t("mobile.agent.lastTime", { when: whenAt(t, locale, activeAt, now) });
  return { line: shown.says === "asleep" ? t("mobile.agent.asleep") : line, when: rests ? last : null };
}
