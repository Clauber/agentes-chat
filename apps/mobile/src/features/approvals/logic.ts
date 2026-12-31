import type { Approval } from "@agenteschat/client";
import { approvalCards, approveAlwaysKinds } from "@agenteschat/client/lib/approval-card";
import { approveAlwaysOffered } from "@agenteschat/client/lib/approval-kind";
import { approvalWords } from "@agenteschat/client/lib/approval-origin";
import { type ApprovalChangeKind, approvalChange, writesSeveral } from "@agenteschat/client/lib/approval-review";
import {
  approvalLetter,
  approvalPostFiles,
  approvalValues,
  approveAlwaysLabel,
  approveAlwaysMenuHint,
  approveAlwaysOffWhy,
  approveAlwaysSeveralHint,
  ownRequestWords,
} from "@agenteschat/client/lib/approval-words";
import { plainLine } from "@agenteschat/client/lib/markdown";
import { linkedName } from "@agenteschat/client/lib/table";
import type { TFunction } from "i18next";
import { genderOf } from "../shared/logic";

/**
 * A request an agent makes before a sensitive action: how risky it is (high
 * risk takes a hold, never a tap), the facts the sheet lists, and the order
 * of what waits on you.
 */

// The verb, the risk and the chips are the web's own rules (`@agenteschat/client/lib/approval-kind`).
export {
  type ApprovalAction,
  type ApprovalTrait,
  approvalAction,
  approvalRisk,
  approvalTraits,
  approveAlwaysOffered,
} from "@agenteschat/client/lib/approval-kind";
export { approveAlwaysHint, approveAlwaysLabel, approveAlwaysOffWhy } from "@agenteschat/client/lib/approval-words";

/** "Aprovar sempre" in a request's ⋯: its words, what it covers or why it's off, and whether it may be picked. */
export interface AlwaysEntry {
  label: string;
  sub: string;
  offered: boolean;
}

/**
 * "Aprovar sempre" in a request's ⋯ for this person (ADR 0273, addendum of 2026-12-16): offered, with what it covers
 * under its name, waiting requests too; else faint with why it is off for them, never hidden from who decides it.
 * Nothing for who doesn't decide it, or once it's decided.
 */
export function approveAlwaysEntry(t: TFunction, a: Approval, name: string): AlwaysEntry | null {
  if (a.status !== "pending" || !a.canDecide) return null;
  const offered = approveAlwaysOffered(a);
  const why = offered ? null : approveAlwaysOffWhy(t, a, name);
  if (!offered && !why) return null;
  return { label: approveAlwaysLabel(t, a), sub: why ?? approveAlwaysMenuHint(t, a, name), offered };
}

/**
 * "Aprovar sempre" in the ⋯ of a card of several, as the web's foot (ADR 0273, addendum of 2026-12-16): "Aprovar
 * sempre: <request>" (`title`, as the card's rows say it) for each kind offered there, with how many of the card's it
 * approves now (`also`, the others of its kind); none offered, the faint one with why.
 */
export function approveAlwaysGroupEntries(
  t: TFunction,
  items: readonly Approval[],
  name: string,
  title: (a: Approval) => string,
  now = Date.now(),
): (AlwaysEntry & { approval: Approval; also: string[] })[] {
  const { kinds, faint } = approveAlwaysKinds(items, now);
  const entries = kinds.map(({ approval, also }) => ({
    approval,
    also,
    label: t("approval.valueLine", { label: approveAlwaysLabel(t, approval), value: title(approval) }),
    sub: approveAlwaysSeveralHint(t, approval, also.length, name),
    offered: true,
  }));
  const why = faint ? approveAlwaysOffWhy(t, faint, name) : null;
  if (!faint || !why) return entries;
  return [...entries, { approval: faint, also: [], label: approveAlwaysLabel(t, faint), sub: why, offered: false }];
}

/**
 * The toast after "Aprovar sempre": the agent won't ask for this again, and where to undo it (its profile). With
 * `routine` ("Sempre nesta rotina"): that routine won't, and the place is its settings.
 */
export function approveAlwaysToast(t: TFunction, name: string, routine?: string | null) {
  if (routine) {
    return { title: t("approval.always.doneRoutine", { routine }), subtitle: t("approval.always.undoRoutine") };
  }
  return { title: t("approval.always.done", { name }), subtitle: t(`mobile.approval.alwaysUndo${genderOf(name)}`) };
}

/** How long a decision is one just made: the card says it went through, not an old one loading. */
const JUST_DECIDED_MS = 10_000;

/** Whether I decided this one a moment ago, on a card or in its tray: its card says so where the key was pressed. */
export function decidedJustNow(
  a: Pick<Approval, "status" | "decidedByUserId" | "decidedAt">,
  meId: string | null,
): boolean {
  if ((a.status !== "approved" && a.status !== "refused") || !meId || a.decidedByUserId !== meId || !a.decidedAt)
    return false;
  return Date.now() - Date.parse(a.decidedAt) <= JUST_DECIDED_MS;
}

/** Waiting on you: pending ones you may decide, in the order the agents asked (the web's `approvalCards` order). */
export function waitingApprovals(list: Approval[], now = Date.now()): Approval[] {
  return approvalCards(
    list.filter((a) => a.status === "pending" && a.canDecide && new Date(a.expiresAt).getTime() > now),
  ).flat();
}

/**
 * The details table of a request: where it goes
 * (`via`: the connector and its account) first, then the exact values it runs with, in words and one level
 * into objects (the web's `approvalValues`: one sent empty has an empty value, which its row says). Only what
 * the request carries; nothing is made up. `label: null` is the "Por onde" row (its label is translated).
 * `long`: every value whole (the request's sheet); else values over 60 characters stay out (cards).
 */
export function approvalTable(
  a: Pick<Approval, "tool" | "title" | "scope" | "detail" | "params" | "connector" | "connectorAccount" | "email">,
  max = 3,
  connectorName: (id: string) => string = (id) => id,
  long = false,
  /** What a post's files are called (`ValueOptions.files`). */
  files?: string,
): { label: string | null; value: string }[] {
  const via = a.connector ? [connectorName(a.connector), a.connectorAccount].filter(Boolean).join(" · ") : "";
  const rows: { label: string | null; value: string }[] = via ? [{ label: null, value: via }] : [];
  for (const [label, value] of approvalValues(a, { max, long, files })) rows.push({ label, value });
  return rows.slice(0, max);
}

/** What a request writes, for the card that decides it (`RequestLines`). */
export interface RequestWords {
  /** An email's or a message's subject, empty when it goes with none. None for any other text. */
  subject?: string;
  /** What the text is, when nothing else says it ("Comment"). */
  kind?: ApprovalChangeKind;
  /** The names of the files a post makes public. */
  files?: string;
  text: string;
  /** It writes another text too, which only its tray says. */
  more?: boolean;
}

/**
 * How many characters of words are read for a text's first lines: a card is drawn often, and a file's text may be a
 * book. Far more than any card shows, so a text that goes on past them never passes for a whole one.
 */
const STARTS = 2000;

/** A line without its formatting marks, a list's item still told as one and a link with the site it leads to. */
function plainRow(line: string) {
  const words = plainLine(line, undefined, linkedName);
  const mark = /^\s*(?:[-*+]|(\d+[.)]))\s/.exec(line);
  return mark && words ? `${mark[1] ?? "•"} ${words}` : words;
}

/**
 * How a text starts, its lines with no words left out. Counted in the words kept, never in the text as written: past a
 * long run of empty lines or an address there may be more, and a card that shows a text whole says it is all there.
 */
function firstRows(text: string) {
  const rows: string[] = [];
  let read = 0;
  for (const line of text.split("\n")) {
    const row = line.trim() && plainRow(line);
    if (!row) continue;
    rows.push(row);
    read += row.length;
    if (read > STARTS) break;
  }
  return rows.join("\n");
}

/**
 * The words a request will send or write, as its tray shows them on their paper (`RequestPaper`): an email's subject and
 * text, a connector's message, a post, a comment or a file's text with no formatting marks, or what the agent says it
 * will do. Empty lines go: on a card they take the room of words. Null for an action that writes no text, and for one
 * to read first (`Approval.readFirst`): its words show only where all of them do.
 */
export function writtenWords(a: Approval): RequestWords | null {
  if (a.readFirst) return null;
  const typed = (text: string) => text.replace(/\s*\n\s*/g, "\n").trim();
  const letter = a.email ?? approvalLetter(a);
  if (letter) return { subject: letter.subject, text: typed(letter.body), more: !a.email && writesSeveral(a) };
  const change = approvalChange(a);
  const files = approvalPostFiles(a) || undefined;
  if (change || files)
    return {
      kind: change?.kind,
      files,
      text: change ? firstRows(change.text) : "",
      more: writesSeveral(a),
    };
  const own = typed(ownRequestWords(a) ?? "");
  return own && own.replace(/\s+/g, " ") !== approvalWords(a) ? { text: own } : null;
}
