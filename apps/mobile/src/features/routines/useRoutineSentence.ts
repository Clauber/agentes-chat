import { type Routine, useChannels, useMailAccounts } from "@agenteschat/client";
import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { dateFormat, formatWallTime, upperFirst } from "@agenteschat/client/lib/format";
import { routineTriggerOptions } from "@agenteschat/client/lib/routines";
import { type RecurrenceRule, WEEKDAYS } from "@agenteschat/ui/recurrence";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useDirectory, useOrgId } from "../shared/hooks";
import { type PickOption, pickOne } from "../shared/PickerSheet";
import { agentOptions } from "../shared/pick-options";
import { type RoutineEventTrigger, useMillionSends, useTargetLabel, useWhenText } from "./hooks";
import {
  draftTrigger,
  isBareCron,
  isReminder,
  type RoutineDraft,
  TARGET_ARTIFACT,
  TARGET_DM,
  TARGET_KEEP,
  type TriggerKind,
  targetChoice,
  targetIcon,
} from "./logic";
import type { SentencePresses } from "./RoutineSentence";
import { HALF_HOURS, nextDays, onceAt, presetOf, withPreset } from "./rule";
import { fillSentence, type Piece, rulePieces } from "./sentence";

/** What a "when" needs more than a pick for: the person's own words, or what the trigger is about. */
const WHEN_WAYS = ["write", "event", "email", "telegram", "webhook", "connector"] as const satisfies (
  | "write"
  | TriggerKind
)[];
/** The row that stops telling the person on their outside chat, among the places it may deliver to. */
const TOLD_STOP = "told-stop";
export type WhenWay = (typeof WHEN_WAYS)[number];

/** The same as a link's own word says it. */
export const whenWay = (word: string | undefined): WhenWay | null => WHEN_WAYS.find((way) => way === word) ?? null;

/**
 * A routine's sentence with what each of its parts offers (ADR 0339), over the draft its page saves as one picks and its
 * form holds. `change`: what was picked; none for who only reads it. `bare`: its "when" is a cron no rule fits, said in
 * its own words. `onWay`: a "when" set by more than a pick; `onWhole`: one that has no parts was pressed (its page opens
 * the form, whose own list would replace an event by an hour in one tap). `onTold`: its message stops going to the
 * person's own chat on an outside app (`Routine.toldThere`), offered where it says it goes there. `ask`: how its choices are asked, for who has
 * something to do around them (a keyboard to bring back).
 */
export function useRoutineSentence({
  routine,
  draft: d,
  bare = isBareCron(routine),
  change,
  onWay,
  onWhole,
  onTold,
  ask = pickOne,
}: {
  routine: Routine | undefined;
  draft: RoutineDraft;
  bare?: boolean;
  change: ((patch: Partial<RoutineDraft>) => void) | null;
  onWay: (way: WhenWay) => void;
  onWhole?: () => void;
  onTold?: () => void;
  ask?: typeof pickOne;
}): { pieces: Piece[]; presses: SentencePresses } {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const orgId = useOrgId();
  const dir = useDirectory();
  const channels = useChannels(orgId);
  const mailboxes = useMailAccounts(orgId);
  const millionSends = useMillionSends();
  const targetLabel = useTargetLabel();
  const whenText = useWhenText();
  // Who may be given it (`createsRoutinesFor`, as the server checks a move to another agent), and the one it has, which
  // whoever edits it needn't talk to.
  const kept = routine?.agentId;
  const agents = useMemo(() => dir.agents.filter((a) => createsRoutinesFor(a) || a.id === kept), [dir.agents, kept]);
  const widget = routine?.target.type === "widget";
  const reminder = Boolean(routine && isReminder(routine));
  const told = routine?.toldThere?.name;
  const { rule } = d;
  const clock = d.kind === "schedule" && !bare;

  const say = (r: RecurrenceRule) => upperFirst(rulePieces(t, locale, r)[0]?.text ?? "", locale);
  const pickWhen = async () => {
    const now = clock ? presetOf(rule) : null;
    const rules: Record<string, RecurrenceRule> = {
      daily: withPreset(rule, "daily"),
      business: withPreset(rule, "business"),
      ...Object.fromEntries(WEEKDAYS.map((day) => [day, { ...withPreset(rule, "weekly"), byWeekday: [day] }])),
    };
    const starts = (options: PickOption[]) => options.map((o, i) => (i === 0 ? { ...o, section: "" } : o));
    const mail = (mailboxes.data?.length ?? 0) > 0;
    const picked = await ask({
      title: t("routines.panel.when"),
      value:
        d.kind !== "schedule"
          ? d.kind
          : now === "weekly"
            ? (rule.byWeekday?.[0] ?? null)
            : now && now !== "custom"
              ? now
              : "write",
      search: false,
      // Some of them ask a second time.
      acts: true,
      options: [
        ...["daily", "business"].map((key) => ({ key, label: say(rules[key] ?? rule) })),
        ...starts(WEEKDAYS.map((key) => ({ key, label: say(rules[key] ?? rule) }))),
        ...starts([
          { key: "monthly", label: now === "monthly" ? say(rule) : t("recurrence.s.monthly", { count: 1 }) },
          { key: "once", label: now === "once" ? say(rule) : t("recurrence.mode.once") },
        ]),
        ...starts([
          { key: "write", label: t("mobile.routines.when.write") },
          // A reminder is a message at an hour: nothing else starts one.
          ...(reminder ? [] : routineTriggerOptions(t, mail, millionSends.length > 0, true))
            .filter((o) => o.value !== "schedule")
            .map((o) => ({ key: o.value, label: o.label, labelLines: 0, sub: o.description, subLines: 0 })),
        ]),
      ],
    });
    if (!picked) return;
    const plain = rules[picked];
    if (plain) return change?.({ kind: "schedule", rule: plain });
    if (picked === "monthly") return pickMonthDay();
    if (picked === "once") return pickDate();
    onWay(picked as WhenWay);
  };
  const pickMonthDay = async () => {
    const monthly = withPreset(rule, "monthly");
    const day = await ask({
      title: t("mobile.routines.when.day"),
      value: String(monthly.byMonthDay?.[0]),
      options: [...Array.from({ length: 28 }, (_, i) => i + 1), -1].map((n) => ({
        key: String(n),
        label: n === -1 ? t("mobile.routines.when.lastDay") : t("mobile.routines.when.monthDay", { day: n }),
      })),
    });
    if (day) change?.({ kind: "schedule", rule: { ...monthly, byMonthDay: [Number(day)] } });
  };
  /** Not the hours, or days, of a single time that have gone by. */
  const comes = (r: RecurrenceRule) => r.freq !== "once" || Date.parse(onceAt(r)) > Date.now();
  const pickDate = async () => {
    const once = withPreset(rule, "once");
    const start = await ask({
      title: t("mobile.routines.when.day"),
      value: once.start,
      search: false,
      options: nextDays()
        .filter((ymd) => comes({ ...once, start: ymd }))
        .map((ymd) => {
          const [y = 0, m = 1, day = 1] = ymd.split("-").map(Number);
          const named = dateFormat(locale, { weekday: "long", day: "numeric", month: "long" });
          return { key: ymd, label: upperFirst(named.format(new Date(y, m - 1, day)), locale) };
        }),
    });
    if (start) change?.({ kind: "schedule", rule: { ...once, start } });
  };
  const pickTime = async () => {
    const [now = "09:00"] = rule.times;
    const time = await ask({
      title: t("recurrence.times"),
      value: now,
      options: [...new Set([...HALF_HOURS, now])]
        .sort()
        .filter((hhmm) => hhmm === now || comes({ ...rule, times: [hhmm] }))
        .map((hhmm) => ({ key: hhmm, label: formatWallTime(locale, hhmm) })),
    });
    if (time) change?.({ rule: { ...rule, times: [time] } });
  };
  const pickAgent = async () => {
    const agentId = await ask({
      title: t("routines.panel.who"),
      value: d.agentId,
      options: agentOptions(agents),
    });
    if (agentId) change?.({ agentId });
  };
  const pickWhere = async () => {
    const target = await ask({
      title: t("routines.panel.where"),
      value: d.target,
      options: [
        // One made in a conversation may go on delivering there.
        ...(routine && targetChoice(routine.target) === TARGET_KEEP
          ? [
              {
                key: TARGET_KEEP,
                label: upperFirst(targetLabel(routine.target), locale),
                leading: { kind: "icon" as const, name: targetIcon(routine.target) },
              },
            ]
          : []),
        ...(channels.data ?? []).map((ch) => ({
          key: ch.id,
          label: ch.name,
          leading: { kind: "icon" as const, name: ch.visibility === "private" ? ("lock" as const) : ("hash" as const) },
        })),
        {
          key: TARGET_DM,
          label: t("routines.target.dm"),
          sub: t("routines.panel.whereHint.dm"),
          leading: { kind: "icon" as const, name: "chat" as const },
        },
        {
          key: TARGET_ARTIFACT,
          label: t("routines.target.artifact"),
          sub: t("routines.panel.whereHint.artifact"),
          leading: { kind: "icon" as const, name: "doc" as const },
        },
        ...(told && onTold
          ? [
              {
                key: TOLD_STOP,
                section: "",
                label: t("routines.toldThere.stop", { surface: told }),
                leading: { kind: "icon" as const, name: "x" as const },
              },
            ]
          : []),
      ],
    });
    if (target === TOLD_STOP) return onTold?.();
    if (target) change?.({ target });
  };
  const pickReport = async () => {
    const report = await ask({
      title: t("routines.panel.report"),
      value: d.report,
      options: (["when_new", "always"] as const).map((value) => ({
        key: value,
        label: t(`routines.report.${value}`),
        sub: t(`routines.panel.reportHint.${value}`),
        subLines: 0,
      })),
    });
    if (report === "always" || report === "when_new") change?.({ report });
  };

  const when: Piece[] =
    d.kind !== "schedule"
      ? [{ text: whenText({ trigger: draftTrigger(d) as RoutineEventTrigger }), part: "when" }]
      : bare && routine
        ? [{ text: whenText(routine), part: "when" }]
        : rulePieces(t, locale, rule);
  const channel = channels.data?.find((ch) => ch.id === d.target);
  const place = widget
    ? (routine?.widget?.title ?? "")
    : d.target === TARGET_DM
      ? t("mobile.routines.sentence.byDm")
      : d.target === TARGET_ARTIFACT
        ? t("mobile.routines.sentence.inDrive")
        : d.target === TARGET_KEEP && routine
          ? targetLabel(routine.target)
          : channel
            ? t("routines.inChannel", { channel: channel.name })
            : t("routines.inConversation");
  const where = told ? t("routines.toldThere.where", { where: place, surface: told }) : place;
  const agent = d.agentId ? dir.nameOf({ type: "agent", id: d.agentId }) : t("mobile.routines.sentence.someAgent");
  const pieces = fillSentence(
    (gaps) => t(`mobile.routines.sentence.${widget ? "updates" : reminder ? "reminds" : "posts"}`, gaps),
    {
      when,
      agent: [{ text: agent, part: "agent" }],
      where: [{ text: where, part: "where" }],
      report: [{ text: t(`mobile.routines.sentence.${d.report === "always" ? "always" : "whenNew"}`), part: "report" }],
    },
  );
  const names = { when: t("routines.panel.when"), time: t("recurrence.times") };
  if (!change) return { pieces, presses: {} };
  return {
    pieces,
    presses: {
      when: { label: names.when, onPress: onWhole ?? (() => void pickWhen()) },
      days: { label: names.when, onPress: () => void pickWhen() },
      time: { label: names.time, onPress: () => void pickTime() },
      ...(reminder
        ? {}
        : {
            agent: { label: t("routines.panel.who"), onPress: () => void pickAgent() },
            where: { label: t("routines.panel.where"), onPress: () => void pickWhere() },
            report: { label: t("routines.panel.report"), onPress: () => void pickReport() },
          }),
    },
  };
}
