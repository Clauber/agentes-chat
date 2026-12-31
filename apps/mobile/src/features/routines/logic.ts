import type {
  Agent,
  GitHubRoutineFilter,
  MailFolder,
  Routine,
  RoutineConnectorTrigger,
  RoutineEmailFilter,
  RoutineEvent,
  RoutineInput,
  RoutinePatch,
  RoutineReport,
  RoutineRunScript,
  RoutineScript,
  RoutineTarget,
  RoutineTargetInput,
} from "@agenteschat/client";
import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { addDays, startOfDay } from "@agenteschat/client/lib/calendar";
import { githubFilterOf, isGitHubPrEvent, sameGitHubFilter } from "@agenteschat/client/lib/routine-github";
import { doneByScript, habitShown } from "@agenteschat/client/lib/routine-script";
import { hearsTelegram } from "@agenteschat/client/lib/routine-telegram";
import {
  byWeekUse,
  cronRule,
  hasFired,
  isEventDriven,
  isRunning,
  pausedFix,
  type RoutineFix,
  type RoutineOrder,
} from "@agenteschat/client/lib/routine-view";
import { type RoutineTriggerKind, TELEGRAM_EVENT, zoneOf } from "@agenteschat/client/lib/routines";
import type { IconName } from "@/ui";
import { defaultRule, fromApiRule, onceAt, onceRule, type RecurrenceRule, toApiRule } from "./rule";

export { scriptChoices } from "@agenteschat/client/lib/routine-script";
export {
  hasFired,
  isEventDriven,
  isRunning,
  type NextLine,
  nextLine,
} from "@agenteschat/client/lib/routine-view";
export { routineTitle } from "@agenteschat/client/lib/routines";

/**
 * Rotinas on the phone, as pure rules (the web's `RoutinesPage` says the same): which routines are live,
 * paused or done, what the list shows under each filter, what the "next" and the runs' lines say, the icons,
 * and the form's draft turned into what the API takes (a new routine, or only what changed). No React Native,
 * no i18n: the screens turn the answers into words.
 */

/** The event list's choices. `TELEGRAM_EVENT` is a choice of "When" itself. */
export const ROUTINE_EVENTS: RoutineEvent[] = [
  "sentry.issue_created",
  "github.pr_opened",
  "github.pr_updated",
  "github.pr_comment",
  "github.pr_closed",
  "issue.created",
  "issue.updated",
  "deploy.succeeded",
];

/** An email routine whose mailbox needs reconnecting (or whose watch fails, or that MillionSend refused). */
export const mailTrouble = (r: Pick<Routine, "trigger">) =>
  (r.trigger.type === "email" || r.trigger.type === "connector") && r.trigger.status && r.trigger.status !== "active"
    ? r.trigger.status
    : null;
/** A run of it is at work: working, waiting for a person or its computer, or paused near its plan's limit. */
export const isAtWork = (r: Pick<Routine, "state">) =>
  isRunning(r) || r.state === "waiting_person" || r.state === "waiting_computer" || r.state === "usage_paused";
/** A one-off that fired and whose run ended: shown muted, under "Concluídos" (while its run works, it is live). */
export const isDoneOnce = (r: Pick<Routine, "trigger" | "active" | "state">) => hasFired(r) && !isAtWork(r);
/** Paused: inactive and not a one-off (a fired one-off is done, or live while its run works). */
export const isPaused = (r: Pick<Routine, "trigger" | "active">) => !r.active && r.trigger.type !== "once";
/** A plain reminder from the chat: the agent's own message at a time, no run (nothing to run or stop). */
export const isReminder = (r: Pick<Routine, "target">) =>
  r.target.type === "conversation" && r.target.reminder === true;

// ── The list ────────────────────────────────────────────────────────────────

/** The list's parts, as they come: by the day of the next run, then what waits for something, then what is off. */
export const ROUTINE_PARTS = ["today", "tomorrow", "later", "event", "paused"] as const;
export type RoutinePart = (typeof ROUTINE_PARTS)[number];

export interface RoutineList<T> {
  /** Only the parts that have something; the one part `used` in the order of the week's use. */
  parts: { key: RoutinePart | "used"; items: T[] }[];
  /** One-offs that already ran, folded after the rest. */
  done: T[];
  /** How many are on, whatever is looked for. */
  active: number;
}

/** Which part of the list a routine that isn't done stands in: one that is at work now is today's. */
export function routinePart(r: Routine, now: Date): RoutinePart {
  if (isRunning(r)) return "today";
  if (isPaused(r)) return "paused";
  if (isEventDriven(r)) return "event";
  const next = r.nextRunAt ? new Date(r.nextRunAt) : null;
  const tomorrow = addDays(startOfDay(now), 1);
  if (!next || next >= addDays(tomorrow, 1)) return "later";
  return next < tomorrow ? "today" : "tomorrow";
}

/**
 * The list under the search, the next to run first; what waits for something and what is off keep the server's order.
 * `whenOf` is when it runs in words (searched too). `order`: by the next run, or the most tokens this week first, those
 * that used as many by their next run. `mine`: only those this person may change.
 */
export function routineList<T extends Routine>(
  list: readonly T[],
  query: string,
  whenOf: (r: T) => string,
  now: Date,
  order: RoutineOrder = "next",
  mine = false,
): RoutineList<T> {
  const asked = query.trim().toLowerCase();
  const shown = list.filter(
    (r) =>
      (!mine || r.canManage) && (!asked || `${r.name} ${r.prompt ?? ""} ${whenOf(r)}`.toLowerCase().includes(asked)),
  );
  const parts = new Map<RoutinePart, T[]>();
  for (const r of shown) {
    if (isDoneOnce(r)) continue;
    const key = routinePart(r, now);
    parts.set(key, [...(parts.get(key) ?? []), r]);
  }
  const at = (r: T) => (isRunning(r) ? 0 : r.nextRunAt ? Date.parse(r.nextRunAt) : Number.POSITIVE_INFINITY);
  // Not a subtraction: two with no next run would give no number.
  const sooner = (a: T, b: T) => (at(a) === at(b) ? 0 : at(a) < at(b) ? -1 : 1);
  const byNext = ROUTINE_PARTS.flatMap((key) => {
    const items = parts.get(key) ?? [];
    if (items.length === 0) return [];
    return [{ key, items: key === "event" || key === "paused" ? items : items.sort(sooner) }];
  });
  const byUse = byNext.flatMap((part) => part.items).sort(byWeekUse);
  return {
    parts: order === "next" ? byNext : byUse.length > 0 ? [{ key: "used", items: byUse }] : [],
    done: shown.filter(isDoneOnce),
    active: list.filter((r) => r.active && !isDoneOnce(r)).length,
  };
}

// ── Icons (the phone's set) ─────────────────────────────────────────────────

/** Where it delivers: a DM, a thread, a channel, the Drive. */
export function targetIcon(target: RoutineTarget): IconName {
  switch (target.type) {
    case "dm":
      return "chat";
    case "conversation":
      return target.threadId ? "reply" : "hash";
    case "artifact":
      return "doc";
    case "widget":
      return "chart";
    default:
      return "hash";
  }
}

/** What starts it: an event, an email, a reminder, the clock. */
export function whenIcon(r: Pick<Routine, "trigger" | "target">): IconName {
  if (r.trigger.type === "event") return "bolt";
  if (r.trigger.type === "email" || r.trigger.type === "connector") return "mail";
  if (r.trigger.type === "webhook") return "globe";
  if (r.trigger.type === "once" && isReminder(r)) return "bell";
  return "clock";
}

/** The state chip's icon (`routineStateWords`' names in the phone's set; running shows the agent's orbit). */
export const STATE_ICON: Record<"repeat" | "pause" | "alert" | "computer" | "waiting" | "spinner", IconName> = {
  repeat: "clock",
  pause: "pause",
  alert: "x",
  computer: "laptop",
  waiting: "wait",
  spinner: "clock",
};

/**
 * The one-tap fix a paused routine offers me (`pausedFix`), for who changes it (`canManage`). "Take over" makes it
 * mine, the server's create check (`takeOverRoutine`, ADR 0053 §6.2): only where I may make one for its agent
 * (`createsRoutinesFor`, its entry in the directory; ADR 0085 addendum of 2026-11-17).
 */
export function fixFor(
  r: Pick<Routine, "active" | "pausedReason" | "target" | "canManage">,
  agent: Pick<Agent, "canManageRoutines" | "canTalk"> | undefined,
): RoutineFix | null {
  const fix = r.canManage ? pausedFix(r) : null;
  return fix === "take_over" && !createsRoutinesFor(agent) ? null : fix;
}

// ── Its script (ADR 0317) ───────────────────────────────────────────────────

/** A script's state in the phone's set (the web's): tested beside its agent, doing the runs, back with the agent. */
export const SCRIPT_ICON: Record<RoutineScript["status"], IconName> = {
  shadow: "code",
  active: "bolt",
  retired: "undo",
};

/** A run's script line's icon: done without AI, or tested or handed to the agent. */
export const runScriptIcon = (mark: RoutineRunScript | undefined): IconName => (doneByScript(mark) ? "bolt" : "code");

// ── Where it delivers (the form) ────────────────────────────────────────────

export const TARGET_DM = "dm";
export const TARGET_ARTIFACT = "artifact";
/** Editing a routine made in the chat (a thread or DM): keep where it delivers. */
export const TARGET_KEEP = "keep";

/** Where a routine delivers, as the form's choice (a channel's id, or one of the words above). */
export function targetChoice(target: RoutineTarget | undefined): string {
  if (!target) return "";
  if (target.type === "channel") return target.channelId;
  if (target.type === "dm") return TARGET_DM;
  if (target.type === "artifact") return TARGET_ARTIFACT;
  return TARGET_KEEP;
}

// ── "Quando chegar um email" ────────────────────────────────────────────────

export const INBOX = "INBOX";

/** The inbox among a mailbox's folders (by role, then by name), or the IMAP name. */
export const inboxOf = (folders: readonly MailFolder[] | undefined) =>
  folders?.find((f) => f.role === "inbox")?.id ?? folders?.find((f) => f.id.toUpperCase() === INBOX)?.id ?? INBOX;

export const isInbox = (folder: string) => folder.toUpperCase() === INBOX;

/** Only the filters that say something (empty ones are left out of the trigger). */
export function cleanFilter(filter: RoutineEmailFilter): RoutineEmailFilter {
  return {
    ...(filter.from && filter.from.length > 0 ? { from: filter.from } : {}),
    ...(filter.subject?.trim() ? { subject: filter.subject.trim() } : {}),
    ...(filter.text?.trim() ? { text: filter.text.trim() } : {}),
  };
}

export interface EmailDraft {
  accountId: string;
  folder: string;
  filter: RoutineEmailFilter;
}

/** The email trigger a routine has (new, or another kind: none picked yet, the inbox). */
export const emailDraftOf = (r: Routine | undefined): EmailDraft =>
  r?.trigger.type === "email"
    ? { accountId: r.trigger.accountId, folder: r.trigger.folder, filter: r.trigger.filter ?? {} }
    : { accountId: "", folder: "", filter: {} };

// ── The form ────────────────────────────────────────────────────────────────

export type TriggerKind = RoutineTriggerKind;

/** "Email no MillionSend" (ADR 0130): the connection and the inbox's address, sender and subject filters. */
export interface ConnectorDraft {
  connectionId: string;
  filter: RoutineConnectorTrigger["filter"];
}

/** Only the filters that say something. */
export const cleanConnectorFilter = (f: RoutineConnectorTrigger["filter"]): RoutineConnectorTrigger["filter"] => ({
  ...(f.to?.trim() ? { to: f.to.trim().toLowerCase() } : {}),
  ...(f.from?.length ? { from: f.from } : {}),
  ...(f.subject?.trim() ? { subject: f.subject.trim() } : {}),
});

const connectorTrigger = (c: ConnectorDraft) => ({
  type: "connector" as const,
  connectionId: c.connectionId,
  event: "millionsend.email.received" as const,
  inboxId: null,
  filter: cleanConnectorFilter(c.filter),
});

/** The phrase the routine was written with, as the person wrote it (made with the web's picker, or new: none). */
export const phraseOf = (r: Routine | undefined) => (r?.trigger.type === "schedule" ? (r.trigger.phrase ?? "") : "");

export { zoneOf };

export const isUtc = (z: string) => z === "UTC" || z === "Etc/UTC";

/** A routine read in UTC (made before time zones): the form starts in my zone, with a hint to keep UTC. */
export const wasUtc = (r: Routine | undefined) => Boolean(r && !isEventDriven(r) && isUtc(zoneOf(r)));

/** The rule kept for a routine on the clock, or the one its plain cron is ("0 9 * * 1"): null for a cron no rule fits. */
const keptRule = (r: Pick<Routine, "trigger">) =>
  r.trigger.type === "schedule" ? (r.trigger.rule ?? cronRule(r.trigger.cron, r.trigger.timezone)) : null;

/** Kept as a cron no rule fits (every 15 minutes): said in its own words, over a rule that only stands in for it. */
export const isBareCron = (r: Pick<Routine, "trigger"> | undefined) => r?.trigger.type === "schedule" && !keptRule(r);

/** The rule a routine runs on, in `zone` (new, or a cron no rule fits: today's weekday at 09:00). */
export function ruleOf(r: Routine | undefined, zone: string, today = new Date()): RecurrenceRule {
  const base = defaultRule(zone, today);
  if (r?.trigger.type === "once") return onceRule(r.trigger.at, zone);
  const kept = r && keptRule(r);
  if (kept) return { ...fromApiRule(kept, base.start), timezone: zone };
  if (!r || r.trigger.type === "schedule") return base;
  return { freq: "weekly", interval: 1, byWeekday: ["MO"], times: ["09:00"], timezone: zone, start: base.start };
}

/** What the form holds. */
export interface RoutineDraft {
  agentId: string;
  /** `targetChoice`: a channel's id, `dm`, `artifact` or `keep`. */
  target: string;
  prompt: string;
  name: string;
  kind: TriggerKind;
  event: RoutineEvent;
  /** A GitHub pull request event's filters. */
  github: GitHubRoutineFilter;
  email: EmailDraft;
  connector: ConnectorDraft;
  rule: RecurrenceRule;
  active: boolean;
  scriptsAllowed?: boolean;
  report: RoutineReport;
}

/** The form for a new routine, or starting from one (`zone`: the zone the form shows). */
export function draftOf(r: Routine | undefined, zone: string, today = new Date()): RoutineDraft {
  return {
    agentId: r?.agentId ?? "",
    target: targetChoice(r?.target),
    prompt: r?.prompt ?? "",
    name: r?.name ?? "",
    kind: hearsTelegram(r) ? "telegram" : r && isEventDriven(r) ? (r.trigger.type as TriggerKind) : "schedule",
    event: r?.trigger.type === "event" && !hearsTelegram(r) ? r.trigger.event : "sentry.issue_created",
    github: githubFilterOf(r?.trigger.type === "event" ? r.trigger.github : null),
    email: emailDraftOf(r),
    connector:
      r?.trigger.type === "connector"
        ? { connectionId: r.trigger.connectionId, filter: r.trigger.filter }
        : { connectionId: "", filter: {} },
    rule: ruleOf(r, zone, today),
    active: r?.active ?? true,
    ...(r && habitShown(r)?.toggle ? { scriptsAllowed: r.scriptsAllowed } : {}),
    report: r?.report ?? "when_new",
  };
}

export function draftTarget(d: RoutineDraft): RoutineTargetInput {
  if (d.target === TARGET_DM) return { type: "dm" };
  if (d.target === TARGET_ARTIFACT) return { type: "artifact" };
  return { type: "channel", channelId: d.target };
}

const emailTrigger = (e: EmailDraft) => ({
  type: "email" as const,
  accountId: e.accountId,
  folder: e.folder || INBOX,
  filter: cleanFilter(e.filter),
});

/** What starts it, as the API takes it: a webhook call, an email, an event, a one-off (its instant) or the rule. */
export function draftTrigger(
  d: Pick<RoutineDraft, "kind" | "event" | "github" | "email" | "connector" | "rule">,
): RoutineInput["trigger"] {
  if (d.kind === "connector") return connectorTrigger(d.connector);
  if (d.kind === "webhook") return { type: "webhook" };
  if (d.kind === "email") return emailTrigger(d.email);
  if (d.kind === "telegram") return { type: "event", event: TELEGRAM_EVENT };
  if (d.kind === "event")
    return { type: "event", event: d.event, ...(isGitHubPrEvent(d.event) ? { github: d.github } : {}) };
  if (d.rule.freq === "once") return { type: "once", at: onceAt(d.rule), timezone: d.rule.timezone };
  return { type: "schedule", rule: toApiRule(d.rule) };
}

/** A new routine from the form (an empty name lets the server name it). */
export function draftInput(d: RoutineDraft): RoutineInput {
  return {
    ...(d.name.trim() ? { name: d.name.trim() } : {}),
    agentId: d.agentId,
    prompt: d.prompt.trim(),
    target: draftTarget(d),
    trigger: draftTrigger(d),
    report: d.report,
  };
}

/** An instant to the minute (a one-off's "when", as the form shows and compares it). */
const minuteOf = (iso: string) => Math.floor(Date.parse(iso) / 60_000);

/**
 * What changed against the routine (`PATCH` sends only this). `savedRule` is the routine's rule as the API
 * takes it, read when the form opened (`JSON.stringify(toApiRule(ruleOf(r, savedZone)))`): "when" counts as
 * changed only when it differs from it, a one-off's when its minute differs, and that of a cron no rule fits only when
 * another was picked or read from a phrase (`ruleTyped`).
 */
export function draftChanges(r: Routine, d: RoutineDraft, savedRule: string, ruleTyped = false): RoutinePatch {
  const patch: RoutinePatch = {};
  if (d.name.trim() && d.name.trim() !== r.name.trim()) patch.name = d.name.trim();
  if (r.prompt !== null && d.prompt.trim() !== r.prompt.trim()) patch.prompt = d.prompt.trim();
  if (d.agentId !== r.agentId) patch.agentId = d.agentId;
  if (d.target !== TARGET_KEEP && d.target !== targetChoice(r.target)) patch.target = draftTarget(d);
  const once = d.rule.freq === "once";
  const triggerChanged =
    d.kind === "connector"
      ? r.trigger.type !== "connector" ||
        JSON.stringify(connectorTrigger(d.connector)) !==
          JSON.stringify(connectorTrigger({ connectionId: r.trigger.connectionId, filter: r.trigger.filter }))
      : d.kind === "webhook"
        ? r.trigger.type !== "webhook"
        : d.kind === "telegram"
          ? !hearsTelegram(r)
          : d.kind === "email"
            ? r.trigger.type !== "email" ||
              JSON.stringify(emailTrigger(d.email)) !==
                JSON.stringify({
                  type: "email",
                  accountId: r.trigger.accountId,
                  folder: r.trigger.folder,
                  filter: cleanFilter(r.trigger.filter ?? {}),
                })
            : d.kind === "event"
              ? r.trigger.type !== "event" ||
                r.trigger.event !== d.event ||
                (isGitHubPrEvent(d.event) && !sameGitHubFilter(d.github, githubFilterOf(r.trigger.github)))
              : once
                ? // To the minute, as the form shows it: the server's instant has seconds ("em 10 minutos"), and a
                  // one-off that already ran would be sent again as a time in the past.
                  r.trigger.type !== "once" || minuteOf(onceAt(d.rule)) !== minuteOf(r.trigger.at)
                : r.trigger.type !== "schedule" ||
                  // The rule that stands in for a cron none fits must never replace it.
                  (isBareCron(r) ? ruleTyped : JSON.stringify(toApiRule(d.rule)) !== savedRule);
  if (triggerChanged) patch.trigger = draftTrigger(d);
  if (d.active !== r.active) patch.active = d.active;
  if (d.report !== r.report) patch.report = d.report;
  if (d.scriptsAllowed !== undefined && d.scriptsAllowed !== r.scriptsAllowed && habitShown(r)?.toggle)
    patch.scriptsAllowed = d.scriptsAllowed;
  return patch;
}

/** A long toast in two parts: its first sentence as the title, the rest under it (the title takes one line). */
export function toastParts(text: string): { title: string; subtitle?: string } {
  const at = text.indexOf(". ");
  if (at < 0 || at + 2 >= text.length) return { title: text };
  return { title: text.slice(0, at + 1), subtitle: text.slice(at + 2) };
}
