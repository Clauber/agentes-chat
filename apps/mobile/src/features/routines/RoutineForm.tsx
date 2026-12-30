import { type Routine, useChannels, useRoutineAction, useRoutines } from "@agenteschat/client";
import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { routineReachWarnings } from "@agenteschat/client/lib/reach";
import { isGitHubPrEvent } from "@agenteschat/client/lib/routine-github";
import { useRoutineSchedule } from "@agenteschat/client/lib/routine-schedule";
import { hearsTelegram, useTelegramLacks } from "@agenteschat/client/lib/routine-telegram";
import {
  blankLeft,
  ownWords,
  type RoutineTemplateOption,
  templateRule,
} from "@agenteschat/client/lib/routine-templates";
import { busyOnComputer, eventWebhook, runsPerDay } from "@agenteschat/client/lib/routine-view";
import { timezoneName, zoneDisplayName } from "@agenteschat/client/lib/routines";
import { nextOccurrences } from "@agenteschat/ui/recurrence";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  confirmAction,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  GroupedTextField,
  PAGE_X,
  SCREEN_X,
  Text,
  UnderGroup,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { GROUPED_ROW, SPACE } from "@/ui/rhythm";
import { weights } from "@/ui/type-scale";
import { boldRuns } from "../chat/actions";
import { AllowTalkAction } from "../chat/ReachLines";
import { MissingScreen } from "../dashboards/parts";
import { routineHref } from "../links/logic";
import { ZoneList } from "../me/AccountPage";
import { Gap, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { useDirectory, useEdition, useMeId, useNamesComputers, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { goBack, successHaptic, useLatest } from "../shared/parts";
import { overLimit, TextArea } from "../shared/TextArea";
import { EventWebhookSetup } from "./EventWebhookSetup";
import { GitHubFilterFields } from "./GitHubFilterFields";
import { askToPause, useFailed, useMyZone, useSay } from "./hooks";
import {
  type ConnectorDraft,
  draftChanges,
  draftInput,
  draftOf,
  type EmailDraft,
  isBareCron,
  isDoneOnce,
  isUtc,
  phraseOf,
  ROUTINE_EVENTS,
  type RoutineDraft,
  ruleOf,
  TARGET_DM,
  toastParts,
  wasUtc,
  zoneOf,
} from "./logic";
import { EmailTriggerFields, MillionSendTriggerFields } from "./MailTrigger";
import { RoutineHabitPermission } from "./RoutineScript";
import { RoutineSentence } from "./RoutineSentence";
import { nextLabel, presetOf, runLabel, toApiRule } from "./rule";
import { TelegramTriggerNote, useOpenTelegram } from "./TelegramTrigger";
import { TemplatePicker } from "./TemplatePicker";
import { useRoutineSentence, type WhenWay } from "./useRoutineSentence";
import { setRoutineZone, useRoutineZone } from "./zone";

const PROMPT_LIMIT = { max: FIELD_LIMITS.routinePrompt };
/** The runs of a "when" one wrote, to check what was understood. */
const CHECKED = 3;

const close = () => goBack("/routines");

/** A zone as the form says it: "Horário de Brasília" (a friendly name) or the city. */
const zoneLabel = (zone: string, locale: string) =>
  zoneDisplayName(zone, locale) ?? (zone.split("/").pop() ?? zone).replace(/_/g, " ");

/**
 * A routine being made, or changed whole: the sentence its page reads as (ADR 0339), over what isn't saved yet, then what
 * its "when" needs more than a pick for, what its agent has to do, and what is seldom touched. The bar's word saves, only
 * what changed, and a back swipe asks first. `when`: the "when" that was asked for where it comes from, which is set
 * here. `begun`: what a new one has already, from the line it was begun in.
 */
export function RoutineForm({
  editId,
  when = null,
  begun = null,
}: {
  editId: string | null;
  when?: WhenWay | null;
  begun?: RoutineDraft | null;
}) {
  const { t } = useTranslation();
  const routines = useRoutines(useOrgId());
  const routine = editId ? routines.data?.find((r) => r.id === editId) : undefined;
  if (editId && !routine)
    return (
      <MissingScreen
        title={t("routines.editTitle")}
        state={routines.isLoading ? "loading" : routines.isError && !routines.data ? "failed" : "gone"}
        onRetry={() => void routines.refetch()}
        gone={t("mobile.notFound.subtitle")}
      />
    );
  return <Form key={routine?.id ?? "new"} routine={routine} asked={when} begun={begun} />;
}

function Form({
  routine,
  asked,
  begun,
}: {
  routine: Routine | undefined;
  asked: WhenWay | null;
  begun: RoutineDraft | null;
}) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const dir = useDirectory();
  const channels = useChannels(orgId);
  const action = useRoutineAction(orgId);
  const editing = Boolean(routine);
  const myZone = useMyZone();
  const startZone = zoneOf(routine) || myZone;
  const [draft, setDraft] = useState<RoutineDraft>(() => ({
    ...(begun ?? draftOf(routine, startZone)),
    ...(asked && asked !== "write" ? { kind: asked } : {}),
  }));
  // Its "when" in the person's own words, which the server reads into a rule, and whether they typed them just now.
  const [phrase, setPhrase] = useState(phraseOf(routine));
  const [typed, setTyped] = useState(false);
  const [writing, setWriting] = useState(asked === "write");
  // Another rule was picked, in place of the one it has.
  const [picked, setPicked] = useState(false);
  const schedule = draft.kind === "schedule";
  const written = typed ? phrase.trim() : "";
  const bare = isBareCron(routine) && !written && !picked;
  const preview = useRoutineSchedule(t, orgId, draft.rule, written, schedule && !bare);
  const d = { ...draft, rule: preview.rule };
  // Anything the person changed (the defaults filled in as lists load are not theirs): a back swipe asks first.
  const [touched, setTouched] = useState(Boolean(begun?.prompt));
  const leave = useUnsavedGuard(touched);
  const edit = useCallback((next: (x: RoutineDraft) => RoutineDraft, filled = false) => {
    if (!filled) setTouched(true);
    setDraft(next);
  }, []);
  const set = (patch: Partial<RoutineDraft>) => edit((x) => ({ ...x, ...patch }));
  const setEmail = useCallback(
    (next: (x: EmailDraft) => EmailDraft, filled?: boolean) => edit((x) => ({ ...x, email: next(x.email) }), filled),
    [edit],
  );
  const setConnector = useCallback(
    (next: (x: ConnectorDraft) => ConnectorDraft, filled?: boolean) =>
      edit((x) => ({ ...x, connector: next(x.connector) }), filled),
    [edit],
  );
  // What the routine had, to tell whether "when" changed.
  const [savedRule] = useState(() => JSON.stringify(toApiRule(ruleOf(routine, startZone))));

  const telegramLacks = useTelegramLacks(orgId, d.agentId, { picked: d.kind === "telegram", routine, me: useMeId() });
  const openTelegram = useOpenTelegram();
  const sentence = useRoutineSentence({
    routine,
    draft: d,
    bare,
    change: (patch) => {
      if (patch.rule) {
        setPicked(true);
        setWriting(false);
        setPhrase("");
        setTyped(false);
      }
      set(patch);
    },
    onWay: (way) => {
      if (way === "telegram" && telegramLacks === "bot") openTelegram();
      setWriting(way === "write");
      set({ kind: way === "write" ? "schedule" : way });
    },
  });

  // My zone may arrive after the form opens (the people list loads): follow it until a zone is picked. One read in UTC,
  // as they were made before time zones, moves to mine once its hour is touched, with a way to keep it: a rename doesn't
  // move it.
  const utc = wasUtc(routine) && (typed || picked);
  const [zoned, setZoned] = useState(false);
  const followsMine = !zoned && (!routine || utc);
  const setZone = useLatest((zone: string) => {
    if (zone === draft.rule.timezone) return;
    setZoned(true);
    setPicked(true);
    edit((x) => ({ ...x, rule: { ...x.rule, timezone: zone } }));
  });
  useEffect(() => {
    if (followsMine)
      setDraft((x) => (x.rule.timezone === myZone ? x : { ...x, rule: { ...x.rule, timezone: myZone } }));
  }, [myZone, followsMine]);
  // "Fuso horário" is a page of its own: the zone picked there comes back through its store.
  const zone = useRoutineZone();
  useEffect(() => {
    if (zone) setZone(zone);
  }, [zone, setZone]);
  useEffect(() => () => setRoutineZone(null), []);

  // The first agent this person makes routines for, and the first channel, until they pick.
  const agents = useMemo(() => dir.agents.filter(createsRoutinesFor), [dir.agents]);
  const firstAgent = agents[0]?.id;
  // A workspace with no channel (one's own, often) hears it by DM.
  const firstChannel = channels.data && (channels.data[0]?.id ?? TARGET_DM);
  useEffect(() => {
    if (!d.agentId && firstAgent) setDraft((x) => ({ ...x, agentId: firstAgent }));
  }, [d.agentId, firstAgent]);
  useEffect(() => {
    if (!d.target && firstChannel) setDraft((x) => ({ ...x, target: firstChannel }));
  }, [d.target, firstChannel]);

  // What is typed in a trigger's own fields is something it takes.
  const [filtersOk, setFiltersOk] = useState(true);
  const github = d.kind === "event" && isGitHubPrEvent(d.event);
  useEffect(() => {
    if (d.kind === "event" && !github) setFiltersOk(true);
  }, [d.kind, github]);
  const whenOk =
    d.kind === "schedule"
      ? preview.valid
      : d.kind === "email"
        ? Boolean(d.email.accountId) && filtersOk
        : d.kind === "connector"
          ? Boolean(d.connector.connectionId) && filtersOk
          : d.kind === "telegram"
            ? // One that already waits on Telegram keeps what it lacks: the rest of it is still changed.
              !telegramLacks || (hearsTelegram(routine) && d.agentId === routine?.agentId)
            : !github || filtersOk;
  const promptHidden = routine !== undefined && routine.prompt === null;
  const [template, setTemplate] = useState<RoutineTemplateOption>();
  const unfilled = blankLeft(d.prompt, template);
  const ready =
    !action.isPending &&
    Boolean(d.agentId) &&
    (promptHidden || d.prompt.trim().length > 0) &&
    !overLimit(d.prompt, PROMPT_LIMIT) &&
    !unfilled &&
    whenOk;

  /** A starting point fills the form; everything in it stays the person's to change. */
  const applyTemplate = (o: RoutineTemplateOption) => {
    const from = o.template;
    setTemplate(o);
    setWriting(false);
    setPhrase("");
    setTyped(false);
    edit((x) => ({
      ...x,
      prompt: o.prompt,
      name: o.label,
      report: o.report,
      kind: from.kind,
      ...(from.kind === "event" ? { event: from.event } : {}),
      ...(from.kind === "schedule" ? { rule: templateRule(from, x.rule) } : {}),
    }));
  };
  const pickTemplate = (o: RoutineTemplateOption) => {
    if (!ownWords(d.prompt, template)) return applyTemplate(o);
    confirmAction({
      title: t("routines.presets.replaceTitle"),
      action: t("routines.presets.replaceConfirm"),
      onConfirm: () => applyTemplate(o),
    });
  };

  /**
   * Saved: a routine that just became a webhook routine opens on its page, where its address is: the page under this
   * form when it was opened from there, else in place of the form.
   */
  const done = (saved: Routine | undefined) => {
    leave();
    if (saved?.trigger.type === "webhook" && routine?.trigger.type !== "webhook")
      router.dismissTo(routineHref(saved.id));
    else close();
  };
  const submit = () => {
    if (!ready) return;
    if (!routine)
      return action.mutate(
        { type: "create", input: draftInput(d) },
        {
          onSuccess: (created) => {
            successHaptic();
            toast({ title: t("routines.form.created"), agentId: d.agentId });
            done(created as Routine);
          },
          onError: failed,
        },
      );
    const patch = draftChanges(routine, d, savedRule, Boolean(written) || picked);
    if (Object.keys(patch).length === 0) return done(routine);
    const save = () =>
      action.mutate(
        { type: "update", id: routine.id, patch },
        {
          onSuccess: (answer) => {
            const saved = answer as Routine | undefined;
            const next = saved?.nextRunAt;
            successHaptic();
            toast({
              ...toastParts(
                next
                  ? t("routines.form.saved", {
                      next: t("routines.next", { when: nextLabel(i18n.language, next, zoneOf(saved)) }),
                    })
                  : t("routines.form.savedNoNext"),
              ),
              agentId: d.agentId,
            });
            done(saved);
          },
          onError: failed,
        },
      );
    if (patch.active === false) askToPause(t, routine, save);
    else save();
  };

  return (
    <SettingsPage
      title={editing ? t("routines.editTitle") : t("routines.new")}
      action={{ label: editing ? t("common.save") : t("mobile.routines.create"), disabled: !ready, onPress: submit }}
      locked={action.isPending}
      busy={action.isPending}
      toolbar
    >
      <View style={styles.says}>
        <RoutineSentence pieces={sentence.pieces} presses={sentence.presses} agentId={d.agentId || null} />
        <WhenNote draft={d} bare={bare} written={writing || typed} preview={preview} />
        {agents.length === 0 && !dir.loading && !editing ? (
          <Text variant="small" tone="muted">
            {t("routines.form.noAgents")}
          </Text>
        ) : null}
        {utc && !bare && !isUtc(d.rule.timezone) ? (
          <>
            <Text variant="small" tone="muted">
              {t("routines.form.utcHint", { zone: timezoneName(d.rule.timezone, i18n.language) })}
            </Text>
            <Button variant="secondary" size="sm" label={t("routines.form.keepUtc")} onPress={() => setZone("UTC")} />
          </>
        ) : null}
      </View>

      {schedule && (writing || bare || presetOf(d.rule) === "custom") ? (
        <>
          {/* "Do seu jeito": what no pick holds, said in words. */}
          <GroupedHeader>{t("mobile.routines.when.custom")}</GroupedHeader>
          <TextArea
            value={phrase}
            onChangeText={(text) => {
              setTouched(true);
              setPhrase(text);
              setTyped(true);
            }}
            placeholder={t("recurrence.phrasePlaceholder")}
            accessibilityLabel={t("mobile.routines.when.custom")}
            multiline={false}
            minHeight={GROUPED_ROW.minHeight}
            autoCorrect={false}
            autoFocus={writing && !phrase}
            returnKeyType="done"
            maxLength={300}
          />
          {preview.error ? <GroupedFooter wrong>{preview.error}</GroupedFooter> : null}
          {preview.retry ? (
            <UnderGroup>
              <Button size="sm" variant="secondary" label={t("common.retry")} onPress={preview.retry} />
            </UnderGroup>
          ) : null}
        </>
      ) : null}
      {d.kind === "event" ? (
        <EventFields draft={d} set={set} onValid={setFiltersOk} />
      ) : d.kind === "email" ? (
        <EmailTriggerFields agentId={d.agentId} value={d.email} onChange={setEmail} onValid={setFiltersOk} />
      ) : d.kind === "connector" ? (
        <MillionSendTriggerFields
          agentId={d.agentId}
          value={d.connector}
          onChange={setConnector}
          onValid={setFiltersOk}
        />
      ) : d.kind === "telegram" && telegramLacks ? (
        <TelegramTriggerNote lacks={telegramLacks} agentId={d.agentId} />
      ) : null}

      <GroupedHeader>{t("routines.form.what")}</GroupedHeader>
      {promptHidden ? (
        <GroupedFooter>{t("routines.detailsHidden")}</GroupedFooter>
      ) : (
        <TextArea
          value={d.prompt}
          onChangeText={(prompt) => set({ prompt })}
          placeholder={t("routines.form.whatPlaceholder")}
          accessibilityLabel={t("routines.form.what")}
          minHeight={WHAT_LEAST}
          limit={PROMPT_LIMIT}
        />
      )}
      {unfilled ? <GroupedFooter>{t("routines.presets.fillBlank")}</GroupedFooter> : null}
      {routine && !promptHidden && !d.prompt.trim() ? (
        <GroupedFooter>{t("routines.form.required")}</GroupedFooter>
      ) : null}
      <ReachWarnings routine={routine} draft={d} />
      {editing ? null : (
        <>
          <Gap />
          <TemplatePicker value={template?.value} onPick={pickTemplate} />
        </>
      )}

      <Gap />
      <GroupedList>
        <GroupedTextField
          key="name"
          stacked
          label={editing ? t("routines.form.title") : t("routines.form.name")}
          value={d.name}
          onChangeText={(name) => set({ name })}
          returnKeyType="done"
          maxLength={120}
        />
        {/* A cron no rule fits keeps its own zone until a phrase or a pick replaces it: nothing here could change it. */}
        {schedule && !bare ? (
          <GroupedRow
            key="zone"
            icon="globe"
            label={t("routines.form.timezone")}
            value={zoneLabel(d.rule.timezone, i18n.language)}
            chevron
            onPress={() => {
              setRoutineZone(d.rule.timezone);
              router.push("/routines/zone");
            }}
          />
        ) : null}
        {routine && !isDoneOnce(routine) ? (
          <GroupedRow
            key="active"
            icon="replay"
            label={t("routines.active")}
            toggle={d.active}
            onPress={() => set({ active: !d.active })}
          />
        ) : null}
      </GroupedList>
      {routine && d.scriptsAllowed !== undefined ? (
        <RoutineHabitPermission
          routine={routine}
          agent={dir.nameOf({ type: "agent", id: d.agentId })}
          allowed={d.scriptsAllowed}
          onChange={(scriptsAllowed) => set({ scriptsAllowed })}
        />
      ) : null}
    </SettingsPage>
  );
}

/**
 * What its "when" comes to, under the sentence: when it runs next, the next few when it was written, to check what was
 * understood, how a trigger that isn't the clock runs it, and how often it wakes someone's computer.
 */
function WhenNote({
  draft: d,
  bare,
  written,
  preview,
}: {
  draft: RoutineDraft;
  bare: boolean;
  written: boolean;
  preview: ReturnType<typeof useRoutineSchedule>;
}) {
  const { t, i18n } = useTranslation();
  const say = useSay();
  const selfHost = useEdition() === "selfhost";
  const namesComputer = useNamesComputers();
  const brain = useDirectory().agentById.get(d.agentId)?.brain;
  const lines: string[] = [];
  if (d.kind !== "schedule")
    lines.push(
      t(
        d.kind === "event" || d.kind === "telegram"
          ? "routines.panel.eventEvery"
          : d.kind === "webhook"
            ? "routines.webhook.newNote"
            : "mail.routine.every",
      ),
    );
  else if (preview.pending) lines.push(t("common.loading"));
  else if (!bare && preview.valid) {
    const { timezone } = d.rule;
    const runs = preview.nextRuns ?? nextOccurrences(d.rule, new Date(), CHECKED).map((x) => x.toISOString());
    const [next] = runs;
    if (written && runs.length > 1)
      lines.push(
        `${t("routines.form.next")}:`,
        ...runs.slice(0, CHECKED).map((iso) => runLabel(i18n.language, iso, timezone)),
      );
    else if (next) lines.push(t("routines.next", { when: nextLabel(i18n.language, next, timezone) }));
    const busy =
      brain && d.rule.freq !== "once"
        ? busyOnComputer({ kind: brain.kind, machineName: brain.computer ?? null }, runsPerDay(toApiRule(d.rule)), {
            selfHost,
            namesComputer,
          })
        : null;
    if (busy) lines.push(say(busy));
  }
  if (lines.length === 0) return null;
  return (
    <Text variant="small" tone="muted" accessibilityLiveRegion="polite">
      {lines.join("\n")}
    </Text>
  );
}

/** Which event starts it and, for a pull request's, which of them. */
function EventFields({
  draft: d,
  set,
  onValid,
}: {
  draft: RoutineDraft;
  set: (patch: Partial<RoutineDraft>) => void;
  onValid: (valid: boolean) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const hook = eventWebhook(d.event);
  const pick = async () => {
    const picked = await pickOne({
      title: t("routines.form.event"),
      note: t("routines.form.eventHelp", { org: org?.name ?? "" }),
      value: d.event,
      options: ROUTINE_EVENTS.map((event) => ({ key: event, label: t(`routines.event.${event}`), labelLines: 0 })),
    });
    const event = ROUTINE_EVENTS.find((e) => e === picked);
    if (event) set({ event });
  };
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="bolt"
          label={t("routines.form.event")}
          sub={t(`routines.event.${d.event}`)}
          subLines={0}
          menu
          onPress={() => void pick()}
        />
      </GroupedList>
      {/* A pull request's events also come without a webhook: its page shows the setup when none reaches. */}
      {isGitHubPrEvent(d.event) ? (
        <GitHubFilterFields
          event={d.event}
          value={d.github}
          onChange={(next) => set({ github: next(d.github) })}
          onValid={onValid}
        />
      ) : hook ? (
        <EventWebhookSetup provider={hook} />
      ) : null}
    </>
  );
}

/** The agents its instructions name that the routine's creator can't reach, with a way to let them in. */
function ReachWarnings({ routine, draft: d }: { routine: Routine | undefined; draft: RoutineDraft }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const me = useMeId();
  // Whose reach the routine has: its creator (kept on edit), else whoever creates it now.
  const creator = routine?.createdByUserId ?? me;
  return routineReachWarnings(d.prompt, dir.agents, {
    agentId: d.agentId || null,
    creatorUserId: creator === me ? null : creator,
    creatorRoleIds: creator ? dir.memberById.get(creator)?.roleIds : undefined,
  }).map((w) => (
    <View key={w.agent.id} style={styles.warning}>
      <Text variant="small" tone="ink2" accessibilityLiveRegion="polite">
        {boldRuns(t("routines.reachWarning.blocked", { ...agentGrammar(w.agent.name) }) as string).map((r, i) =>
          r.bold ? (
            <Text key={String(i)} variant="small" tone="ink" style={styles.bold}>
              {r.text}
            </Text>
          ) : (
            r.text
          ),
        )}
      </Text>
      {creator ? <AllowTalkAction agent={w.agent} userId={creator} /> : null}
    </View>
  ));
}

/** "Fuso horário" of the routine form, pushed over it: a pick goes back into the form. */
export function RoutineZonePage() {
  const { t } = useTranslation();
  const zone = useRoutineZone();
  return (
    <ZoneList
      title={t("routines.form.timezone")}
      value={zone}
      onPick={(picked) => {
        if (picked) setRoutineZone(picked);
        goBack();
      }}
    />
  );
}

/** Four lines of what it has to do, before it grows. */
const WHAT_LEAST = SPACE[8] * 4;
const styles = StyleSheet.create({
  // On the title's own edge: the page gives its cards the rest.
  says: { paddingHorizontal: PAGE_X - SCREEN_X, paddingTop: SPACE[2], gap: SPACE[4], alignItems: "flex-start" },
  bold: { fontWeight: weights.semibold },
  warning: { paddingTop: SPACE[2], paddingHorizontal: SPACE[1], gap: SPACE[2], alignItems: "flex-start" },
});
