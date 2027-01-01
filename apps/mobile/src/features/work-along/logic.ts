import type { ManagedTask } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import type { WorkItem } from "@agenteschat/client/lib/working";
import type { TFunction } from "i18next";
import { latestFirst } from "../chats/logic";
import { type AppHref, chatHref } from "../links/logic";

/**
 * Who is at work beside the search's field, the phone's Agora (ADR 0128 addendum of 2026-11-14): what it shows and where
 * a tap goes, apart from React Native so it can be tested.
 */

/** A plain answer is over before it's worth a face: a run shows once it has gone on this long. */
export const ALONG_AFTER_MS = 45_000;

/**
 * The one piece of work worth carrying across the places: the newest long one (a mission, a task, a run past
 * `ALONG_AFTER_MS`). Null when there is none, and the face goes away with it, so a quick reply never makes it flash.
 */
export function workAlong(work: readonly WorkItem[], now: number): { lead: WorkItem; others: number } | null {
  const long = work.filter((w) => w.kind !== "run" || now - new Date(w.since).getTime() >= ALONG_AFTER_MS);
  const lead = [...long].sort((a, b) => latestFirst(a.since, b.since))[0];
  return lead ? { lead, others: long.length - 1 } : null;
}

/**
 * What it says to a screen reader and over its menu: "Atlas · a pedido da Ada" (work Ada handed it, `forName`), "Atlas ·
 * Corrigir o link", "Atlas está trabalhando".
 */
export function alongWords(t: TFunction, lead: WorkItem, name: string, forName?: string): string {
  if (forName) {
    const what = t("chat.consultPanel.asked", agentGrammar(forName));
    return t("mobile.along.on", { name, what });
  }
  return lead.what ? t("mobile.along.on", { name, what: lead.what }) : t("mobile.along.working", { name });
}

/** A tap: one piece of work opens its place (work handed off, at the reply that handed it); several, the task manager. */
export const alongHref = (lead: WorkItem, others: number): AppHref | "/task-manager" =>
  others > 0 ? "/task-manager" : chatHref(lead.channelId, lead.threadId, lead.messageId);

/** The run behind it, what its long press stops or opens the steps of; a mission has none. */
export const alongRunId = (lead: Pick<WorkItem, "key">) => (lead.key.startsWith("r:") ? lead.key.slice(2) : null);

/**
 * A long press's items, by the task manager's list: "Ver passos" for a run it lists, "Parar" for who may stop it. A run
 * it doesn't list (two agents' work for someone who only reads where it was handed off) has no steps to show: none,
 * and the press opens the work's place.
 */
export const runMenuItems = (task: Pick<ManagedTask, "canStop"> | undefined): ("steps" | "stop")[] =>
  task ? (task.canStop ? ["steps", "stop"] : ["steps"]) : [];
