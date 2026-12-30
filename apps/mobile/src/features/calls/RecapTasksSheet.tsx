import { cutAtWord } from "@agenteschat/adapters/redact";
import { type CallRecapCard, type CallRecapItem, type Message, useApi, useMakeRecapTasks } from "@agenteschat/client";
import { recapStepsLeft } from "@agenteschat/client/lib/call-card";
import { errorText, noAnswer } from "@agenteschat/client/lib/errors";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { overLimitText } from "@agenteschat/client/lib/message-length";
import {
  proposedStep,
  STEP_TITLE_MAX,
  type StepDraft,
  stepLine,
  stepSent,
  stepsAnswered,
} from "@agenteschat/client/lib/recap-tasks";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AccessibilityInfo, Platform, StyleSheet, View } from "react-native";
import {
  Button,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Locked,
  SHEET_GAP,
  SheetFoot,
  SheetTitle,
  SMALL_TEXT,
  Text,
  useToast,
} from "@/ui";
import { useSheetWay } from "@/ui/tray";
import { useChipLine } from "../chat/look";
import { TaskDue, TaskWho } from "../issues/TaskFields";
import { useStartAgent } from "../issues/useStartAgent";
import { namedActor, withAgentFaces } from "../shared/Face";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useDirectory, useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { overLimit, TextArea } from "../shared/TextArea";
import { TitleArea } from "../shared/TitleArea";
import { keepRecap, type StepChoice, useRecap, useStepChoice } from "./recap-now";

const TITLE_LIMIT = { max: STEP_TITLE_MAX };
const DESCRIPTION_LIMIT = { max: FIELD_LIMITS.issueDescription };

const without = <T,>(all: Readonly<Record<string, T>>, ids: ReadonlySet<string>) =>
  Object.fromEntries(Object.entries(all).filter(([id]) => !ids.has(id)));

/** What each step proposes, and what its task will hold: the proposal until somebody writes over it. */
function useDrafts(edits: StepChoice["edits"]) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const proposed = (step: CallRecapItem) => proposedStep(t, step, cutAtWord(step.text, STEP_TITLE_MAX), dir);
  return { proposed, draftOf: (step: CallRecapItem) => ({ ...proposed(step), ...edits[step.id] }) };
}

/**
 * The agents picked for tasks whose answer was lost, offered once the recap says the tasks exist, as nobody asked them
 * to start. Said by the recap's card: the sheet they were picked in may have closed by then.
 */
export function useUnaskedAgents(card: CallRecapCard | null) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const startAgent = useStartAgent();
  const [{ unasked }, setChoice] = useStepChoice(card?.callId ?? "");
  useEffect(() => {
    const made = (card?.actionItems ?? []).flatMap(({ id, taskNumber: number }) => {
      const agentId = unasked[id];
      return agentId && number !== null ? [{ id, number, agentId }] : [];
    });
    const [first] = made;
    if (!first) return;
    setChoice((was) => ({ unasked: without(was.unasked, new Set(made.map(({ id }) => id))) }));
    const ask = () => {
      for (const { number, agentId } of made)
        api.issues.get(orgId, number).then(
          (task) => startAgent.run(task, agentId, { created: true }, true),
          (error: unknown) => toast({ title: errorText(t, error, i18n.language), icon: "x" }),
        );
    };
    // One toast for them all: of several, the host keeps the first and the last.
    toast({
      title:
        made.length === 1
          ? t("issues.form.notStarted", {
              number: first.number,
              ...agentGrammar(dir.nameOf({ type: "agent", id: first.agentId })),
            })
          : t("mobile.phoneCall.recap.notStarted", { count: made.length }),
      icon: "x",
      action: { label: t("issues.form.askAgain"), onPress: ask },
    });
  });
}

/**
 * "Create tasks" on a call's recap, the web's `RecapTasksDialog` as a sheet: the steps with no task yet, none ticked,
 * each edited on the sheet's next page (what, who, by when). Nothing is made before its button, which counts. With one
 * step left its fields open at once. Closed, it makes nothing and keeps what was picked and written. The list is the
 * recap's as it is now: a step that gets its task elsewhere leaves it, or, once somebody wrote in it here, stays to be
 * read and copied until the sheet closes.
 */
export function RecapTasksSheet({ callId, message }: { callId: string; message: Pick<Message, "id" | "channelId"> }) {
  const card = useRecap(callId);
  return card ? <Steps card={card} message={message} /> : null;
}

function Steps({ card, message }: { card: CallRecapCard; message: Pick<Message, "id" | "channelId"> }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const { startAt } = useSheetWay();
  const orgId = useOrgId();
  const toast = useToast();
  const dir = useDirectory();
  const make = useMakeRecapTasks(orgId, message);
  const startAgent = useStartAgent();
  const [{ on, edits, why, unasked }, setChoice] = useStepChoice(card.callId);
  const { proposed, draftOf } = useDrafts(edits);
  const small = useChipLine(SMALL_TEXT.variant);
  const [failure, setFailure] = useState<string | null>(null);
  const left = recapStepsLeft(card);
  // The one step it opened on, whatever comes back to the recap meanwhile.
  const [single] = useState(left.length === 1 ? (left[0]?.id ?? null) : null);
  // While it sends, the list stays as it was pressed: the recap's own news would take its rows away one by one.
  const [sending, setSending] = useState<CallRecapItem[] | null>(null);
  const through = useHoldWhileBusy(sending !== null);
  const steps =
    sending ??
    card.actionItems
      .filter((step) => (single === null || step.id === single) && (step.taskNumber === null || edits[step.id]))
      // The ones the last press made no task of lead, each with why.
      .sort((a, b) => Number(Boolean(why[b.id])) - Number(Boolean(why[a.id])));
  const open = steps.filter((step) => step.taskNumber === null);
  const chosen = single === null ? open.filter((step) => on.includes(step.id)) : open;
  const all = open.length > 0 && chosen.length === open.length;
  /** What its task can't hold, in its field's own words; null when it all fits. */
  const tooLong = (step: CallRecapItem) => {
    const { title, description } = draftOf(step);
    const [text, { max }] = overLimit(title, TITLE_LIMIT) ? [title, TITLE_LIMIT] : [description, DESCRIPTION_LIMIT];
    return overLimit(text, { max }) ? overLimitText(t, i18n.language, text.trim().length, max) : null;
  };
  const ready = chosen.length > 0 && !chosen.some(tooLong);

  /**
   * Of the steps shown here, the ones that have a task by now, made by another press or by one whose answer was lost.
   * One whose agent waits to be asked is said by the recap's card (`useUnaskedAgents`).
   */
  const sayTaken = (taken: CallRecapItem[], now: Pick<CallRecapCard, "actionItems">) => {
    const quiet = taken.filter(({ id }) => !unasked[id]);
    const [only] = quiet;
    if (!only) return;
    const number = quiet.length === 1 && now.actionItems.find((item) => item.id === only.id)?.taskNumber;
    toast({
      title: number ? t("callRecap.takenOne", { number }) : t("callRecap.taken", { count: quiet.length }),
      icon: "issue",
    });
  };

  const done = useRef(false);
  const close = (then?: () => void) => {
    done.current = true;
    sheet.close(then);
  };
  const had = useRef(open);
  useEffect(() => {
    if (sending || done.current) return;
    const gone = had.current.filter(({ id }) => !open.some((step) => step.id === id));
    had.current = open;
    // Pressed, no answer came, and they were made after all.
    if (gone.some(({ id }) => single !== null || on.includes(id))) setFailure(null);
    if (steps.length > 0) return;
    // The last ones got their task elsewhere: nothing is left to choose.
    sayTaken(gone, card);
    close();
  });

  /** Said by VoiceOver as well, which hears no text that comes on screen; TalkBack does (`accessibilityLiveRegion`). */
  const sayRefused = (text: string) => {
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
  };

  // Two presses may come before the first one is drawn.
  const pressed = useRef(false);
  const send = async () => {
    if (pressed.current) return;
    pressed.current = true;
    const picked = new Map(chosen.map((step) => [step.id, stepSent(step.id, draftOf(step))]));
    /** The agents of these steps still wait to be asked. */
    const leaveUnasked = (ids: string[]) =>
      setChoice((was) => ({
        unasked: {
          ...was.unasked,
          ...Object.fromEntries(
            ids.flatMap((id) => {
              const starter = picked.get(id)?.starter;
              return starter ? [[id, starter.id]] : [];
            }),
          ),
        },
      }));
    const waiting = chosen.flatMap(({ id }) => (unasked[id] ? [id] : []));
    setSending(steps);
    setFailure(null);
    setChoice((was) => ({ why: {}, unasked: without(was.unasked, new Set(waiting)) }));
    try {
      const now = await make.mutateAsync({ callId: card.callId, items: [...picked.values()].map(({ item }) => item) });
      const { made: _made, failed: _failed, ...recap } = now;
      keepRecap(recap);
      const start = () => {
        for (const { id, issueId, number } of now.made) {
          const { starter, others = [] } = picked.get(id) ?? {};
          if (starter) startAgent.run({ id: issueId, number, assignees: others }, starter.id, { created: true });
        }
      };
      const answer = stepsAnswered(t, chosen, now, i18n.language);
      const { taken } = answer;
      leaveUnasked(waiting.filter((id) => !answer.done.has(id)));
      const settle = () =>
        setChoice((was) => ({
          on: was.on.filter((id) => answer.why[id]),
          edits: without(was.edits, answer.done),
          why: answer.why,
        }));
      // One with something written stays in the list, which says it has its task.
      sayTaken(
        taken.filter(({ id }) => !edits[id]),
        now,
      );
      const count = Object.keys(answer.why).length;
      if (answer.done.size > 0) successHaptic();
      if (count === 0 && !taken.some(({ id }) => edits[id])) {
        // Once the sheet is gone: its rows keep their checks and what was written on the way down, and an alert over one
        // that is leaving (an agent that can't start) goes with it.
        const after = () => {
          settle();
          start();
        };
        through(() => close(after));
        // Somewhere else took the app meanwhile, and the sheet with it.
        if (!done.current) after();
        return;
      }
      settle();
      start();
      setSending(null);
      if (count === 0) return;
      const notMade = t("callRecap.notMade", { count });
      // The one step's own reason stands over its fields.
      if (single === null) setFailure(notMade);
      sayRefused([notMade, ...new Set(Object.values(answer.why))].join(" "));
      startAt?.(0);
    } catch (error) {
      leaveUnasked(noAnswer(error) ? [...picked.keys()] : waiting);
      const text = errorText(t, error, i18n.language);
      setFailure(text);
      sayRefused(text);
      setSending(null);
    } finally {
      pressed.current = false;
    }
  };

  const title = t(single === null ? "callRecap.makeTasks" : "issues.form.create");
  const [only] = steps;
  return (
    <>
      <SheetTitle title={title} />
      <Locked when={sending !== null} style={styles.body}>
        {single !== null ? (
          only && <StepFields callId={card.callId} step={only} />
        ) : (
          <GroupedList>
            <GroupedRow
              label={t("wiki.bulk.selectAll")}
              checked={all || (chosen.length > 0 && "mixed")}
              many="box"
              disabled={open.length === 0}
              onPress={() => setChoice(() => ({ on: all ? [] : open.map((step) => step.id) }))}
            />
            {steps.map((step) => {
              const words = draftOf(step).title.trim() || proposed(step).title;
              const edit = () => sheet.push(<StepPage callId={card.callId} stepId={step.id} />);
              // Somebody wrote in it and it got its task elsewhere: only to be read.
              if (step.taskNumber !== null)
                return (
                  <GroupedRow
                    key={step.id}
                    label={words}
                    labelLines={0}
                    sub={t("callRecap.takenOne", { number: step.taskNumber })}
                    subLines={0}
                    faint
                    chevron
                    onPress={edit}
                  />
                );
              const picked = on.includes(step.id);
              const draft = draftOf(step);
              const line = stepLine(t, i18n.language, draft, dir.nameOf);
              const wrong = why[step.id] ?? (picked ? tooLong(step) : null);
              return (
                <GroupedRow
                  key={step.id}
                  label={words}
                  labelLines={0}
                  below={
                    line || wrong ? (
                      <>
                        {line ? (
                          <Text variant={SMALL_TEXT.variant} tone={SMALL_TEXT.tone}>
                            {withAgentFaces(
                              line,
                              draft.assignees.map((who) => namedActor(who, dir.nameOf(who))),
                              small,
                            )}
                          </Text>
                        ) : null}
                        {wrong ? <Wrong>{wrong}</Wrong> : null}
                      </>
                    ) : null
                  }
                  said={[line, wrong].filter(Boolean).join(", ")}
                  checked={picked}
                  many="box"
                  onPress={() =>
                    setChoice((was) => ({
                      on: picked ? was.on.filter((id) => id !== step.id) : [...was.on, step.id],
                    }))
                  }
                  buttons={[
                    {
                      icon: "pen",
                      label: t("vault.access.editOf", { what: words }),
                      onPress: () => {
                        setChoice((was) => (was.on.includes(step.id) ? {} : { on: [...was.on, step.id] }));
                        edit();
                      },
                    },
                  ]}
                />
              );
            })}
          </GroupedList>
        )}
      </Locked>
      <SheetFoot>
        <View style={[styles.foot, failure ? styles.said : null]}>
          {failure ? <Wrong>{failure}</Wrong> : null}
          <Button
            wide
            wrap
            variant="primary"
            label={single === null && chosen.length > 0 ? t("callRecap.createCount", { count: chosen.length }) : title}
            disabled={!ready}
            loading={sending !== null}
            onPress={() => void send()}
          />
        </View>
      </SheetFoot>
    </>
  );
}

const Wrong = ({ children }: { children: ReactNode }) => (
  <Text variant="footnote" tone="danger" accessibilityLiveRegion="polite">
    {children}
  </Text>
);

/** A step's own page: every keystroke is kept in the choice, so its one button only goes back. */
function StepPage({ callId, stepId }: { callId: string; stepId: string }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const step = useRecap(callId)?.actionItems.find((item) => item.id === stepId);
  if (!step) return null;
  return (
    <>
      <SheetTitle title={t("agentPackage.edit")} />
      <View style={styles.body}>
        <StepFields callId={callId} step={step} />
      </View>
      <SheetFoot>
        <Button wide variant="primary" label={t("agentPackage.done")} onPress={sheet.back} />
      </SheetFoot>
    </>
  );
}

/** What a step's task will hold, in New task's own fields. Once it has its task, its words are only read. */
function StepFields({ callId, step }: { callId: string; step: CallRecapItem }) {
  const { t } = useTranslation();
  const [{ edits, why }, setChoice] = useStepChoice(callId);
  const { proposed, draftOf } = useDrafts(edits);
  const draft = draftOf(step);
  const taken = step.taskNumber;
  const edit = (patch: Partial<StepDraft>) =>
    setChoice((was) => ({ edits: { ...was.edits, [step.id]: { ...was.edits[step.id], ...patch } } }));
  return (
    <>
      {taken !== null ? (
        <Text variant="footnote" tone="muted" accessibilityLiveRegion="polite">
          {t("callRecap.takenOne", { number: taken })}
        </Text>
      ) : why[step.id] ? (
        <Wrong>{why[step.id]}</Wrong>
      ) : null}
      <TitleArea
        title={draft.title}
        onTitle={(title) => edit({ title })}
        placeholder={proposed(step).title}
        accessibilityLabel={t("issues.form.title")}
        limit={TITLE_LIMIT}
        editable={taken === null}
      />
      {/* Empty, the field says its own name. */}
      {proposed(step).description ? <GroupedHeader>{t("issues.description")}</GroupedHeader> : null}
      <TextArea
        value={draft.description}
        onChangeText={(description) => edit({ description })}
        placeholder={t("mobile.issues.form.description")}
        accessibilityLabel={t("mobile.issues.form.description")}
        minHeight={96}
        limit={DESCRIPTION_LIMIT}
        scrollEnabled={false}
        editable={taken === null}
      />
      {taken === null ? (
        <>
          <TaskWho value={draft.assignees} onChange={(assignees) => edit({ assignees })} />
          <GroupedList>
            <TaskDue value={draft.dueDate} onChange={(dueDate) => edit({ dueDate })} />
          </GroupedList>
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  body: { gap: SHEET_GAP },
  foot: { gap: SHEET_GAP },
  // The sheet fades what passes under its foot by a button's room: words over the button stand clear of it.
  said: { paddingTop: SHEET_GAP },
});
