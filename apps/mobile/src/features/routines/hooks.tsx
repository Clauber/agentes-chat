import {
  type Routine,
  type RoutineInput,
  type RoutineTarget,
  useChannels,
  useCustomServers,
  useDms,
  useMailAccounts,
  useRoutineAction,
} from "@agenteschat/client";
import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { addDays, startOfDay } from "@agenteschat/client/lib/calendar";
import { formatTime, upperFirst, whenAt } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { telegramTrouble } from "@agenteschat/client/lib/routine-telegram";
import {
  atWorkWords,
  isInLine,
  type RoutineFix,
  routineChannelOf,
  runAtWork,
  WAITING_KEYS,
  type Words,
} from "@agenteschat/client/lib/routine-view";
import {
  browserTimezone,
  onceParts,
  routineHookUrl,
  routineZoneNote,
  TELEGRAM_EVENT,
} from "@agenteschat/client/lib/routines";
import type { TFunction } from "i18next";
import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useRealtime } from "@/providers/realtime";
import { confirmAction, type HeaderAction, type HeaderMenuItem, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { shortDate } from "../calendar/logic";
import { widgetHref } from "../links/logic";
import { chooseAction } from "../settings/parts";
import { useDirectory, useErrorToast, useMeId, useOrgId } from "../shared/hooks";
import { copyText, errorHaptic, successHaptic, useLatest } from "../shared/parts";
import { isAtWork, isInbox, mailTrouble, nextLine, routineTitle, toastParts, zoneOf } from "./logic";
import { nextLabel, scheduleSentence } from "./rule";

/** Rotinas' words and actions, shared by the list, a routine's screen and the form. */

/** A routine's form to edit it ("Nova rotina"'s screen, with the routine). */
export const editRoutineHref = (id: string) => `/routines/new?edit=${id}`;

/** While a run works (or waits), it is asked about again this often: its state and its next run move on. */
const WORKING_POLL_MS = 15_000;
/** The same with the socket open, which brings every run's queueing, start and end (`routine.runs`). */
const WORKING_POLL_LIVE_MS = 60_000;

/** Asks again now and then while a routine works, so what the page says of it goes on being true. */
export function useWorkingPoll(working: boolean, refetch: () => unknown) {
  const socketOpen = useRealtime().status === "open";
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void refetch(), socketOpen ? WORKING_POLL_LIVE_MS : WORKING_POLL_MS);
    return () => clearInterval(timer);
  }, [working, socketOpen, refetch]);
}

/** Says the routine's words (`lib/routine-view`): its key and values, else its fallback key. */
export function useSay() {
  const { t } = useTranslation();
  return useCallback(
    (w: Words) => {
      const tt = t as unknown as (key: string, options?: Record<string, unknown>) => string;
      return tt(w.key, { ...w.values, ...(w.fallback ? { defaultValue: tt(w.fallback) } : {}) });
    },
    [t],
  );
}

/** My time zone: my profile's in this workspace, else the phone's. */
export function useMyZone(): string {
  const dir = useDirectory();
  const meId = useMeId();
  return (meId ? dir.memberById.get(meId)?.timezone : null) || browserTimezone() || "UTC";
}

/** The connections that bring MillionSend's emails (ADR 0130), which a routine may wait for. */
export const useMillionSends = () =>
  (useCustomServers(useOrgId()).data ?? []).filter((s) => s.events?.includes("millionsend.email.received"));

/** What starts a routine that isn't the clock, as the server says it and as a form does. */
export type RoutineEventTrigger = Extract<
  RoutineInput["trigger"],
  { type: "event" | "email" | "webhook" | "connector" }
>;

/**
 * "Quando" in words, in the routine's zone (named when it isn't the phone's, the zone next runs are drawn in). A cron no
 * words fit comes between backticks: drawn with `CodeWords`.
 */
export function useWhenText() {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const mailboxes = useMailAccounts(orgId);
  return useCallback(
    (r: { trigger: Routine["trigger"] | RoutineEventTrigger }) => {
      if (r.trigger.type === "email") {
        const { accountId, folder } = r.trigger;
        const address = mailboxes.data?.find((a) => a.id === accountId)?.address ?? t("mail.routine.unknownMailbox");
        return folder && !isInbox(folder)
          ? t("mail.routine.whenFolder", { address, folder })
          : t("mail.routine.when", { address });
      }
      if (r.trigger.type === "event" && r.trigger.event === TELEGRAM_EVENT) return t("routines.form.start.telegram");
      if (r.trigger.type === "event") return t(`routines.event.${r.trigger.event}`);
      if (r.trigger.type === "webhook") return t("routines.webhook.when");
      if (r.trigger.type === "connector") {
        const { to } = r.trigger.filter;
        return to ? t("mail.routine.when", { address: to }) : t("mail.routine.whenMillionSend");
      }
      const zone = r.trigger.timezone || "UTC";
      const zoneNote = routineZoneNote(zone, i18n.language);
      if (r.trigger.type === "once")
        return t("routines.once", { ...onceParts(i18n.language, r.trigger.at, zone), zone: zoneNote });
      return `${scheduleSentence(t, i18n.language, r.trigger, new Date(), false)}${zoneNote}`;
    },
    [t, i18n.language, mailboxes.data],
  );
}

/** What keeps what a routine waits for from reaching it, in words: its mailbox, or its Telegram bot. Null: nothing. */
export function useTrouble() {
  const { t } = useTranslation();
  const { agentById } = useDirectory();
  return useCallback(
    (r: Routine): string | null => {
      const mail = mailTrouble(r);
      if (mail) return t(mail === "error" ? "mail.routine.error" : "mail.routine.needsReconnect");
      const telegram = telegramTrouble(r);
      if (telegram === "bot") return t("routines.form.noTelegram");
      const agent = agentGrammar(agentById.get(r.agentId)?.name ?? "");
      return telegram ? t("mail.routine.connectorReadsNone", { ...agent, connector: "Telegram" }) : null;
    },
    [t, agentById],
  );
}

/** "Próxima em 10 min" (within a day), else "Próxima: sex 16 out, 10:00"; a one-off, an event, a pause. */
export function useNextText() {
  const { t, i18n } = useTranslation();
  const say = useSay();
  return useCallback(
    (r: Routine, now: Date, listed?: readonly string[]): string => {
      const n = nextLine(r, now, listed);
      switch (n.kind) {
        case "running":
          return say(atWorkWords(r));
        case "fired":
          return t("routines.firedAt", { when: whenAt(t, i18n.language, n.at, now) });
        case "canceled":
          return t("routines.canceled");
        case "paused":
          return t("routines.paused");
        case "email":
        case "event":
        case "webhook":
          if (n.week === 0) return t(WAITING_KEYS[n.kind]);
          return t(n.kind === "email" ? "mail.routine.thisWeek" : "routines.eventThisWeek", { count: n.week });
        case "none":
          return "";
        case "soon":
          return t("routines.nextSoon");
        case "minutes":
          return t("routines.nextIn", { when: t("format.inMinutes", { count: n.minutes }) });
        case "hours":
          return t("routines.nextIn", {
            when: n.m ? t("routines.hoursMinutes", { h: n.h, m: n.m }) : t("format.inHours", { count: n.h }),
          });
        case "at":
          return t("routines.next", { when: nextLabel(i18n.language, n.iso, zoneOf(r)) });
      }
    },
    [t, i18n.language, say],
  );
}

/**
 * The next run at a row's end, whose heading says the day when it is near: "In 10 min", "8:00 AM", "Fri, Dec 4"; "Now"
 * while it runs, "Queued" while that run waits its turn; empty for one that is off or waits on something other than the clock.
 */
export function useNextShort() {
  const { t, i18n } = useTranslation();
  return useCallback(
    (r: Routine, now: Date): string => {
      const n = nextLine(r, now);
      if (n.kind === "running") return t(isInLine(r) ? "routines.outcome.queued" : "calendar.now");
      if (n.kind === "soon" || n.kind === "minutes") {
        const time = t("format.inMinutes", { count: n.kind === "minutes" ? n.minutes : 1 });
        return upperFirst(t("followUps.inTime", { time }), i18n.language);
      }
      if ((n.kind !== "hours" && n.kind !== "at") || !r.nextRunAt) return "";
      const at = new Date(r.nextRunAt);
      return at < addDays(startOfDay(now), 2)
        ? formatTime(i18n.language, r.nextRunAt)
        : upperFirst(shortDate(i18n.language, at), i18n.language);
    },
    [t, i18n.language],
  );
}

/** Where it delivers, short: "#produto", "na DM com a Infra", "no #produto (thread)", "Drive". */
export function useTargetLabel() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const channels = useChannels(orgId);
  const dms = useDms(orgId);
  return useCallback(
    (target: RoutineTarget) => {
      if (target.type === "channel") {
        const c = channels.data?.find((x) => x.id === target.channelId);
        return c ? `#${c.name}` : "#";
      }
      // From the chat: "na DM com o Dev", "no #produto (thread)".
      if (target.type === "conversation") {
        const dm = dms.data?.find((d) => d.channelId === target.channelId);
        if (dm) return t("routines.inDm", agentGrammar(dm.with.name));
        const c = channels.data?.find((x) => x.id === target.channelId);
        if (!c) return t("routines.inConversation");
        return target.threadId
          ? t("routines.inThread", { channel: c.name })
          : t("routines.inChannel", { channel: c.name });
      }
      // A widget's own routine (ADR 0135): it redoes its widget, with no message.
      if (target.type === "widget") return t("mobile.dashboards.routineTarget");
      return target.type === "dm" ? t("routines.target.dmShort") : t("routines.target.artifactShort");
    },
    [t, channels.data, dms.data],
  );
}

/**
 * A failed write, felt as well as read: why, in the person's words. "Try again" is said only where it may work, never of
 * a permission one hasn't got or of a server out of reach.
 */
export function useFailed() {
  const say = useErrorToast();
  return useCallback(
    (error: unknown) => {
      errorHaptic();
      say(error);
    },
    [say],
  );
}

/**
 * Stopping a routine's run asks first, wherever one can be stopped: it ends with nothing posted, so there is no reply to
 * press Continue on. `title`: null where the routine's name isn't known (a computer's line). `helpers`: the agents it
 * asked, which stop with it. `atLimit`: it waits on its plan's or budget's limit, so stopping it is "Don't run it".
 */
export function askToStopRun(
  t: TFunction,
  {
    title,
    agent,
    helpers = 0,
    atLimit = false,
  }: { title: string | null; agent: string; helpers?: number | undefined; atLimit?: boolean },
  onConfirm: () => void,
) {
  if (atLimit && helpers === 0)
    return confirmAction({
      title: t("mobile.ai.dontRunTitle"),
      text: t("mobile.ai.dontRunText"),
      action: t("routines.usagePause.dontRun"),
      onConfirm,
    });
  confirmAction({
    title:
      helpers > 0
        ? t("taskManager.confirm.chainTitle", { name: agent, count: helpers })
        : title
          ? t("routines.stopTitle", { title })
          : t("routines.stopTitleUnnamed"),
    text: t("routines.stopBody", agentGrammar(agent)),
    action: helpers > 0 ? t("taskManager.confirm.stop", { count: helpers + 1 }) : t("routines.stop"),
    onConfirm,
  });
}

/** Pausing a routine ends the run it has at work, which asks first as stopping it does. */
export function askToPause(t: TFunction, r: Routine, onConfirm: () => void) {
  if (!isAtWork(r)) return onConfirm();
  confirmAction({
    title: t("routines.pauseRunningTitle", { title: routineTitle(r) }),
    text: t("routines.pauseRunningBody"),
    action: t("routines.pause"),
    onConfirm,
  });
}

/** Pause, resume, run, stop and the one-tap fixes: one place for the toasts they say (as the web's). */
export function useRoutineControls(r: Routine) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const failed = useFailed();
  const action = useRoutineAction(orgId);
  const say = (text: string) => toast({ ...toastParts(text), agentId: r.agentId });
  const agent = dir.nameOf({ type: "agent", id: r.agentId });
  const setActive = useLatest((active: boolean) => {
    const ends = !active && isAtWork(r);
    action.mutate(
      { type: "active", id: r.id, active },
      {
        onSuccess: () =>
          say(t(active ? "routines.resumedToast" : ends ? "routines.pausedRunningToast" : "routines.pausedToast")),
        onError: failed,
      },
    );
  });
  // Stop ends whatever the routine runs by then: only the run that was asked about.
  const stop = useLatest((asked: string | undefined) => {
    if (runAtWork(r) !== asked) return;
    action.mutate(
      { type: "stop", id: r.id },
      {
        onSuccess: () =>
          say(t(r.state === "usage_paused" ? "routines.usagePause.canceledToast" : "routines.stoppedToast")),
        onError: failed,
      },
    );
  });
  /** Its message stops going to the person's own chat on an outside app, with a way back in the toast. */
  const tellThere = (toldThere: boolean) => {
    const surface = r.toldThere?.name;
    action.mutate(
      { type: "update", id: r.id, patch: { toldThere } },
      {
        onSuccess: () => {
          if (!toldThere)
            toast({
              title: t("routines.toldThere.stopped", { surface }),
              icon: "check",
              action: { label: t("members.undo"), onPress: () => tellThere(true) },
            });
        },
        onError: failed,
      },
    );
  };
  return {
    action,
    setActive: (active: boolean) => (active ? setActive(true) : askToPause(t, r, () => setActive(false))),
    /** `onError`: what says that it starts goes back to what it was. */
    run: (onError?: () => void) =>
      action.mutate(
        { type: "run", id: r.id },
        {
          onSuccess: successHaptic,
          onError: (error) => {
            onError?.();
            failed(error);
          },
        },
      ),
    stop: () => {
      const asked = runAtWork(r);
      askToStopRun(t, { title: routineTitle(r), agent, atLimit: r.state === "usage_paused" }, () => stop(asked));
    },
    /** "Voltar ao agente", or "Parar o teste" while it is tested (ADR 0317): its agent does every run again. */
    undoScript: (testing: boolean) =>
      action.mutate(
        { type: "undoScript", id: r.id },
        {
          onSuccess: () => say(t(testing ? "routines.script.testStopped" : "routines.script.undone")),
          onError: failed,
        },
      ),
    /** "Pode virar hábito" (ADR 0317), off by default: on, its agent may be asked for one; off, its habit stops at once. */
    allowHabits: (allowed: boolean) =>
      action.mutate({ type: "update", id: r.id, patch: { scriptsAllowed: allowed } }, { onError: failed }),
    tellThere,
    continueUsage: () =>
      action.mutate(
        { type: "continueUsage", id: r.id },
        {
          onSuccess: (saved) =>
            (saved as Routine).state !== "usage_paused" && say(t("routines.usagePause.continuedToast")),
          onError: failed,
        },
      ),
    fix: (fix: RoutineFix) => {
      const channelId = routineChannelOf(r.target);
      if (fix === "add_agent" && channelId)
        action.mutate(
          { type: "addAgent", id: r.id, agentId: r.agentId, channelId },
          {
            onSuccess: () => say(t("routines.fix.addedToast", { name: dir.nameOf({ type: "agent", id: r.agentId }) })),
            onError: failed,
          },
        );
      else if (fix === "take_over")
        action.mutate(
          { type: "takeOver", id: r.id },
          { onSuccess: () => say(t("routines.fix.takenToast")), onError: failed },
        );
      else
        action.mutate(
          { type: "active", id: r.id, active: true },
          { onSuccess: () => say(t("routines.resumedToast")), onError: failed },
        );
    },
  };
}

/**
 * The routine's "…" in its screen's bar: Abrir widget or Editar, Duplicar, Copiar URL do webhook and Apagar (with the
 * system's confirmation), only what the viewer may do. On iOS the system's own menu opens from the bar button
 * (`PushedHeader actions`); Android lists the same choices in the app's sheet (`chooseAction`). Null with nothing to
 * offer. `onDeleted`: after Apagar worked (the screen goes back).
 */
export function useRoutineMenu(
  r: Routine,
  onDeleted?: () => void,
  /** The screen's own items on top (Pause or Resume). */
  first: HeaderMenuItem[] = [],
): HeaderAction | null {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const action = useRoutineAction(useOrgId());
  const dir = useDirectory();
  const title = routineTitle(r);
  const remove = () =>
    confirmAction({
      title: t("routines.deleteTitle", { name: title }),
      text: t("common.joinSentences", {
        a: isAtWork(r) ? t("routines.deleteBodyRunning") : t("routines.deleteBody"),
        b: t("common.cantUndo"),
      }),
      action: t("routines.deleteConfirm"),
      onConfirm: () =>
        action.mutate(
          { type: "delete", id: r.id },
          {
            onSuccess: () => {
              successHaptic();
              toast({ title: t("routines.deleted") });
              onDeleted?.();
            },
            onError: failed,
          },
        ),
    });
  const duplicate = () =>
    action.mutate(
      { type: "duplicate", id: r.id, name: t("routines.copyName", { name: r.name }) },
      {
        onSuccess: (copy) => {
          const name = (copy as Routine | undefined)?.name ?? r.name;
          toast({ ...toastParts(t("routines.duplicated", { name })), agentId: r.agentId });
        },
        onError: failed,
      },
    );
  const hookUrl = routineHookUrl(r);
  // The copy's word is copyText's to say (Android 13 and later say it themselves); a refusal is said everywhere.
  const copyWebhook = async () => {
    const ok = await copyText(hookUrl ?? "", {
      sensitive: true,
      confirm: () => toast({ title: t("routines.webhookCopied") }),
    });
    if (!ok) toast({ title: t("mobile.app.failed"), icon: "x" });
  };
  const items: HeaderMenuItem[] = [...first];
  // A widget's routine is changed from its widget (ADR 0135): "Open widget" stands for Edit, and it isn't duplicated.
  const widget = r.target.type === "widget" ? r.target : null;
  if (widget)
    items.push({
      icon: "chart",
      sf: "square.grid.2x2",
      label: t("widgets.notice.openWidget"),
      onPress: () => router.push(widgetHref(widget.widgetId, widget.dashboardId)),
    });
  else if (r.canManage)
    items.push({
      icon: "pen",
      sf: "pencil",
      label: t("routines.edit"),
      onPress: () => router.push(editRoutineHref(r.id)),
    });
  // A copy is a new routine, its copier's: only for who may make one for its agent (`createsRoutinesFor`, ADR 0085
  // addendum of 2026-11-17), not for its creator alone, who still edits it.
  if (!widget && createsRoutinesFor(dir.agentById.get(r.agentId)))
    items.push({ icon: "duplicate", sf: "plus.square.on.square", label: t("routines.duplicate"), onPress: duplicate });
  if (r.canManage && hookUrl)
    items.push({ icon: "link", sf: "link", label: t("routines.copyWebhook"), onPress: () => void copyWebhook() });
  if (r.canManage)
    items.push({ icon: "trash", sf: "trash", label: t("routines.delete"), destructive: true, onPress: remove });
  if (items.length === 0) return null;
  return {
    icon: "more",
    sf: "ellipsis",
    label: t("routines.more", { name: title }),
    menu: items,
    onPress: () =>
      chooseAction(
        title,
        items.map((i) => ({ label: i.label, icon: i.icon, destructive: i.destructive, onPress: i.onPress })),
        t("mobile.common.cancel"),
      ),
  };
}
