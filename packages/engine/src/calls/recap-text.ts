import { isConfidential } from "../confidential";
import { neutralizeUntrusted } from "../untrusted";
import type { CallRecapCard } from "./types";

type Meta = Record<string, unknown> | null | undefined;

/** `meta.callRecap` of a message, or null: tolerates anything stored there. */
export function callRecapOf(meta: Meta): CallRecapCard | null {
  const card = meta?.callRecap as Partial<CallRecapCard> | undefined;
  return card && card.v === 1 && typeof card.callId === "string" && Array.isArray(card.actionItems)
    ? (card as CallRecapCard)
    : null;
}

/** A confidential message keeps its card in its meta: only its people read it. */
const readable = (meta: Meta) => (isConfidential(meta) ? null : callRecapOf(meta));

/** On one line, so nothing said in a call can pass for a line of the recap's own. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * A recap's card as an agent reads it, whose message says only its title; null for any other message. An outside
 * meeting's holds strangers' words: whoever prints it frames it and marks what it returns as from outside.
 */
export function recapText(meta: Meta): string | null {
  const card = readable(meta);
  if (!card) return null;
  const nameOf = new Map(card.participants.map((p) => [p.id, p.name]));
  const people = [
    ...card.participants.map((p) => (p.kind === "agent" ? `${p.name} (agent)` : p.name)),
    ...(card.outsiders ?? []).map((p) => (p.member ? p.name : `${p.name} (not recognised)`)),
  ];
  const items = card.actionItems.map((i) => {
    const owner = i.owner ? nameOf.get(i.owner.id) : i.ownerName && `${i.ownerName} (not recognised)`;
    const facts = [owner && `owner: ${owner}`, i.due && `due ${i.due}`, i.taskNumber && `task #${i.taskNumber}`];
    const known = facts.filter(Boolean).join("; ");
    return `- ${i.text}${known ? ` [${known}]` : ""}`;
  });
  const list = (title: string, lines: string[]) => (lines.length ? [title, ...lines] : []);
  const start = card.startedAt.slice(0, 16).replace("T", " ");
  const minutes = Math.max(1, Math.round(card.durationMs / 60_000));
  const what = card.outside
    ? "Recap of an outside meeting, with what people from outside the workspace said in it"
    : "Recap of a call";
  const written =
    card.state === "writing"
      ? ["It is still being written."]
      : card.state === "failed"
        ? ["It couldn't be written. What was said is kept."]
        : [
            ...(items.length ? list("Action items:", items) : ["No action items."]),
            ...list(
              "Decisions:",
              card.decisions.map((d) => `- ${d}`),
            ),
            ...list(
              "What was talked about:",
              card.sections.map((s) => `- ${s.title}: ${s.text}`),
            ),
          ];
  return neutralizeUntrusted(
    [
      `[${what}: "${card.title}", ${start} UTC, ${minutes} min, call id ${card.callId}]`,
      `People: ${people.join(", ")}`,
      ...written,
    ]
      .map(oneLine)
      .join("\n"),
  );
}

/** The words of a recap's card alone, for the search index: people read them there too. "" for any other message. */
export function recapWords(meta: Meta): string {
  const card = readable(meta);
  if (!card) return "";
  const said = [
    ...card.actionItems.map((i) => i.text),
    ...card.decisions,
    ...card.sections.map((s) => `${s.title}: ${s.text}`),
  ];
  return neutralizeUntrusted([card.title, ...said].map(oneLine).join("\n"));
}

/** What a recap is and how to open it, under its message in a prompt's history; "" for any other message. */
export function recapNote(m: { id: string; meta?: Meta }): string {
  if (!readable(m.meta)) return "";
  return `[The message above is a call's recap card, with who was there, action items, decisions and what was talked about: expand ${m.id} opens it, read_call_transcript with that id has every line said]`;
}
