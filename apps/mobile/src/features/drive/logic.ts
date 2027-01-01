import type { Artifact, ArtifactFilters, ArtifactKind } from "@agenteschat/client";
import type { DriveSort } from "@agenteschat/client/lib/drive";
import { fileIcon } from "@agenteschat/client/lib/files";
import { daysBetween } from "@agenteschat/client/lib/format";
import type { FileRef } from "../files/logic";

/**
 * The Drive on the phone (ADR 0339): its types and which of them have a word over the list, what it asks the server
 * for, and its list's headings. Pure: the screen draws it.
 */

export type DriveType =
  | "all"
  | "documents"
  | "spreadsheets"
  | "presentations"
  | "canvases"
  | "images"
  | "tables"
  | "diffs";
/** In their order: the live files (ADR 0196 §9) after documents, as the New menu lists them. */
export const DRIVE_TYPES: DriveType[] = [
  "all",
  "documents",
  "spreadsheets",
  "presentations",
  "canvases",
  "images",
  "tables",
  "diffs",
];

/** The types with a word over the list: always these, so no word moves from under the finger that knows its place. */
export const TYPES_IN_ROW: ReadonlySet<DriveType> = new Set<DriveType>(["all", "documents", "spreadsheets", "images"]);

/**
 * The other types, in the menu: the ones the Drive holds something of (`counts`, by kind, of the whole Drive; null:
 * not known, so all of them) and the one in effect (`on`).
 */
export function typesInMenu(counts: Partial<Record<ArtifactKind, number>> | null, on: DriveType): DriveType[] {
  return DRIVE_TYPES.filter(
    (type) =>
      !TYPES_IN_ROW.has(type) &&
      (type === on || !counts || Boolean(driveKinds(type)?.some((kind) => (counts[kind] ?? 0) > 0))),
  );
}

/** A file of the Drive as it is opened: at its version, its kind and its name saying what it is before it loads. */
export const driveRef = (a: Pick<Artifact, "id" | "kind" | "title" | "version">): FileRef => ({
  id: a.id,
  version: a.version,
  title: a.title,
  kind: a.kind,
});

/** What a file is before (or without) its content: by kind, uploaded files by their name. */
export type CardShape = "document" | "table" | "diff" | "image" | "spreadsheet" | "slides" | "canvas" | "file";

export function cardShape(a: Pick<Artifact, "kind" | "title">): CardShape {
  switch (a.kind) {
    case "document":
      return "document";
    case "table":
      return "table";
    case "diff":
      return "diff";
    case "spreadsheet":
    case "slides":
    case "canvas":
      return a.kind;
    case "file":
      return fileIcon(a.title) === "image" ? "image" : "file";
    default:
      // Diagrams and HTML pages: a file tile.
      return "file";
  }
}

export function matchesType(a: Pick<Artifact, "kind" | "title">, type: DriveType): boolean {
  if (type === "all") return true;
  const icon = a.kind === "file" ? fileIcon(a.title) : null;
  switch (type) {
    case "documents":
      return a.kind === "document" || icon === "document";
    case "images":
      return icon === "image";
    case "tables":
      return a.kind === "table" || icon === "table";
    case "diffs":
      return a.kind === "diff";
    case "spreadsheets":
      return a.kind === "spreadsheet";
    // An uploaded deck is a presentation too (it opens as its slides, ADR 0198).
    case "presentations":
      return a.kind === "slides" || icon === "slides";
    case "canvases":
      return a.kind === "canvas";
  }
}

/**
 * The kinds the server narrows a type to: the kinds that can hold that type. An uploaded file is one kind on the server
 * whatever it holds, so a type that takes files gets them all and the phone keeps the ones its name says are of the
 * type (`matchesType`).
 */
export function driveKinds(type: DriveType): ArtifactKind[] | undefined {
  switch (type) {
    case "all":
      return undefined;
    case "documents":
      return ["document", "file"];
    case "images":
      return ["file"];
    case "tables":
      return ["table", "file"];
    case "diffs":
      return ["diff"];
    case "spreadsheets":
      return ["spreadsheet"];
    case "presentations":
      return ["slides", "file"];
    case "canvases":
      return ["canvas"];
  }
}

/**
 * What a Drive screen lists (`useArtifacts`, whose key they are): the files of a type (`driveKinds`), looked for through
 * the whole Drive, or of every type, those of the folder it shows (`folderId`, null: the top level).
 */
export function driveListFilters(type: DriveType, folderId: string | null): ArtifactFilters {
  const kinds = driveKinds(type);
  return kinds ? { kinds } : { folderId };
}

/**
 * Whether the Drive asks for the server's next page by itself: fewer files of the type than it shows, more pages on
 * the server, none on its way, the first page in (not the last filter's, shown while the new one loads) and the last
 * page asked for not failed (that one waits for the person: asking again at once would never stop).
 */
export function keepsLooking(at: {
  matched: number;
  wanted: number;
  hasNextPage: boolean;
  fetching: boolean;
  placeholder: boolean;
  failed: boolean;
}): boolean {
  return at.matched < at.wanted && at.hasNextPage && !at.fetching && !at.placeholder && !at.failed;
}

/**
 * What the Drive shows: the rows' shape while it loads or while it still looks for files of the type (nothing found
 * yet, more pages to read), why it didn't load, nothing (with or without filters), or the files.
 */
export type DriveShows = "loading" | "failed" | "empty" | "noMatch" | "files";

export function driveShows(at: {
  loading: boolean;
  failed: boolean;
  matched: number;
  hasNextPage: boolean;
  placeholder: boolean;
  filtered: boolean;
}): DriveShows {
  if (at.failed) return "failed";
  if (at.loading) return "loading";
  if (at.matched > 0) return "files";
  if (at.placeholder || at.hasNextPage) return "loading";
  return at.filtered ? "noMatch" : "empty";
}

/** Nothing in it at all (no file, no folder, nothing sought): no search or types to sift nothing, the empty state alone. */
export const driveBare = (shows: DriveShows, folders: number) => shows === "empty" && folders === 0;

/**
 * The path under a folder's title: the Drive (`drive`, its name), then the folders above this one, each a way back
 * there. Never the folder itself, which the title names, and nothing right under the Drive, where the back button is
 * the one step up.
 */
export function folderSteps(
  trail: readonly { id: string; name: string }[],
  drive: string,
): { id: string | null; name: string }[] {
  const steps = [{ id: null, name: drive }, ...trail.slice(0, -1).map((f) => ({ id: f.id, name: f.name }))];
  return steps.length < 2 ? [] : steps;
}

export type DriveSectionLabel =
  | { kind: "today" }
  | { kind: "week" }
  | { kind: "month"; year: number; month: number }
  | { kind: "type"; type: ArtifactKind };

export interface DriveSection {
  /** Stable: "today", "week", "2026-09", a kind, or "all". */
  key: string;
  /** What stands over it; nothing over a list by name. */
  label: DriveSectionLabel | null;
  files: Artifact[];
}

/** What a file stands under: the day it changed (today, the last 7 days, then its month), its kind, or nothing. */
function sectionOf(a: Artifact, order: DriveSort, now: Date): Omit<DriveSection, "files"> {
  if (order === "name") return { key: "all", label: null };
  if (order === "kind") return { key: a.kind, label: { kind: "type", type: a.kind } };
  const days = daysBetween(a.updatedAt, now);
  if (days <= 0) return { key: "today", label: { kind: "today" } };
  if (days < 7) return { key: "week", label: { kind: "week" } };
  const at = new Date(a.updatedAt);
  const [year, month] = [at.getFullYear(), at.getMonth()];
  return { key: `${year}-${String(month + 1).padStart(2, "0")}`, label: { kind: "month", year, month } };
}

/** The files, already in their order, under its headings. */
export function driveSections(files: readonly Artifact[], order: DriveSort, now = new Date()): DriveSection[] {
  const out: DriveSection[] = [];
  for (const a of files) {
    const { key, label } = sectionOf(a, order, now);
    const last = out.at(-1);
    if (last?.key === key) last.files.push(a);
    else out.push({ key, label, files: [a] });
  }
  return out;
}

/** The folders shown over the files as a page opens; two more than that aren't worth a line of their own. */
const FOLDERS_FIRST = 6;
export const foldersShown = <T>(folders: readonly T[]): readonly T[] =>
  folders.length <= FOLDERS_FIRST + 2 ? folders : folders.slice(0, FOLDERS_FIRST);

/**
 * The least a card takes, by how large the text is. A folder's holds its icon and the air around its name as they are,
 * and a word of some nine letters beside them: in less than that, one was broken in its middle ("Campanh as").
 */
const CARD_LEAST = {
  file: (fontScale: number) => 130 * fontScale,
  folder: (fontScale: number) => 61 + 86 * fontScale,
} as const;
export type CardOf = keyof typeof CARD_LEAST;

/** How many cards stand side by side in this width: two on a phone, one where large text leaves no room for a name. */
export const cardColumns = (of: CardOf, width: number, gap: number, fontScale: number): number =>
  Math.max(1, Math.floor((width + gap) / (CARD_LEAST[of](fontScale) + gap)));

/** What a file is, in a word (`mobile.drive.kind.<key>`): for who hears its row, where its page is only seen. */
export function kindKey(
  a: Pick<Artifact, "kind" | "title">,
): "document" | "table" | "diff" | "image" | "spreadsheet" | "slides" | "canvas" | "file" {
  const shape = cardShape(a);
  if (shape !== "file") return shape;
  if (a.kind !== "file") return "file";
  const icon = fileIcon(a.title);
  return icon === "document" ? "document" : icon === "slides" ? "slides" : "file";
}
