import {
  type CanceledReturn,
  type ComputerSummary,
  type EndedTask,
  type ManagedTask,
  type PendingReturn,
  useCancelFollowUp,
  useContinueTasks,
} from "@agenteschat/client";
import { returnClock, returnWhen } from "@agenteschat/client/lib/agent-work";
import { errorText } from "@agenteschat/client/lib/errors";
import { dayLabel, daysBetween, formatLineTime, keepWhole } from "@agenteschat/client/lib/format";
import {
  endedState,
  endedText,
  returnCanceledText,
  returnPlace,
  taskSince,
  taskState,
  taskTime,
  taskTitle,
} from "@agenteschat/client/lib/task-manager";
import type { AgentColorName } from "@agenteschat/ui/agent/engine";
import { memo, type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";
import { STORED } from "@/lib/storage";
import {
  Button,
  Icon,
  LIST_PREVIEW,
  ListRow,
  PixelOrbit,
  PixelStopped,
  Pressable,
  SectionHeader,
  SheetTitle,
  slopOf,
  Text,
  useFontScale,
  useReducedMotion,
  useRowSize,
  useToast,
  weights,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE, rowLines } from "@/ui/type-scale";
import { approvalHeadline } from "../approvals/parts";
import { CollapsibleSection, useCollapsedSections } from "../chats/HomeSection";
import { latestFirst } from "../chats/logic";
import { chatHref } from "../links/logic";
import { useOpenQueue } from "../queue/QueueSheet";
import { Face, OpensAgent } from "../shared/Face";
import { useColors, useDirectory, useErrorToast, useMeId, useNow, useOrgId, useWhen } from "../shared/hooks";
import { type ActionItem, ActionList } from "../shared/parts";
import { useWaitingApprovals } from "../shared/queries";
import { useSheet } from "../shared/SheetHost";
import {
  busyComputers,
  type LineTone,
  type RowState,
  rowState,
  taskLine,
  taskScreenHref,
  taskSection,
  tasksByState,
} from "./logic";
import { EndMark, MarkedLine, useAgentColor, WaitLines } from "./parts";

/**
 * The task manager's rows and sections (ADR 0128), the list's and an agent's tasks' alike: by how each task stands,
 * not by who asked. "Esperando você" and "Trabalhando" with their counts; "Mais tarde" (what waits its turn, is held or
 * waits on someone else, and the returns agents set), with why its line waits said once at its top; "Terminadas
 * hoje" folded until opened (remembered), or open while something in it can go on. Each row is a list's own, a line
 * each: its agent's face, the title and its time, and under them how it stands.
 */

/** Rows whose agent moves (a long list stays light). */
const LIVE_ROWS = 8;

const MINUTE = 60_000;

/** The sections that fold closed until opened, remembered on this phone. */
const OPENABLE = ["ended"] as const;

/**
 * Whether a task's time shows seconds (`taskTime`): its clock while it works ("6:12"), or a wait under a minute
 * ("12 s"); a longer wait says minutes or more ("25 min"), and what comes later shows no time.
 */
function showsSeconds(task: ManagedTask, now: number): boolean {
  if (taskSection(task) === "later") return false;
  if (taskState(task) !== "waiting") return true;
  const since = task.wait?.since ? Date.parse(task.wait.since) : taskSince(task);
  return now - since < MINUTE;
}

/**
 * Rows that come and go while the person watches (a task stopped, one that ended) fade, and what stays slides into
 * place; nothing moves with reduced motion.
 */
export function useRowMotion() {
  const reduced = useReducedMotion();
  return reduced
    ? { fade: {}, layout: undefined }
    : {
        fade: { entering: FadeIn.duration(160), exiting: FadeOut.duration(120) },
        layout: LinearTransition.duration(220),
      };
}

/**
 * The sections under a list's large title. `faces`: each row leads with its agent's face (the task manager); an
 * agent's own tasks go without, its face is in the bar.
 */
export function TaskSections({
  tasks,
  returns,
  ended,
  canceled,
  computers,
  stopping,
  faces,
  most,
}: {
  tasks: readonly ManagedTask[];
  returns: readonly PendingReturn[];
  /** What ended today, and what a lack of credit stopped before that can go on (`endedOf`). */
  ended: readonly EndedTask[];
  canceled: readonly CanceledReturn[];
  computers: readonly ComputerSummary[];
  /** Tasks being stopped from here or their screens read "Parando…". */
  stopping: ReadonlySet<string>;
  faces: boolean;
  /** How many of what ended are drawn so far (`useGrowingList`): days with no credit leave hundreds. */
  most: number;
}) {
  const { t, i18n } = useTranslation();
  const meId = useMeId();
  const { fade, layout } = useRowMotion();
  const { collapsed: opened, toggle } = useCollapsedSections<(typeof OPENABLE)[number]>(
    STORED.taskManagerOpened,
    OPENABLE,
  );
  // Each second only while a row shows seconds; otherwise the minute pace.
  const ticking = tasks.some((task) => showsSeconds(task, Date.now()));
  const now = useNow(ticking ? 1000 : MINUTE);
  // What says minutes or a time of day moves once a minute beside a ticking clock: its rows (memoized) skip the rest.
  const minuteNow = ticking ? now - (now % MINUTE) : now;
  const by = useMemo(() => tasksByState(tasks), [tasks]);
  const busy = useMemo(() => busyComputers(by.later, computers), [by.later, computers]);
  // What each request waiting on you asks, once its words are in ("Quer seu ok · Enviar um e-mail").
  const approvals = useWaitingApprovals();
  const okWhat = useMemo(
    () =>
      new Map(approvals.flatMap((a) => (a.runId ? [[a.runId, approvalHeadline(t, a, i18n.language)] as const] : []))),
    [approvals, t, i18n.language],
  );
  const endedRows = useMemo(
    () =>
      [
        ...ended.map((e) => ({ at: e.finishedAt, key: e.runId, task: e, canceled: null })),
        ...canceled.map((r) => ({ at: r.canceledAt, key: r.messageId, task: null, canceled: r })),
      ].sort((a, b) => latestFirst(a.at, b.at)),
    [ended, canceled],
  );
  const goOn = useContinueTasks(useOrgId());
  const failed = useErrorToast();
  const going = goOn.isPending ? goOn.variables : null;
  const continuable = ended.filter((e) => e.canContinue).map((e) => e.runId);
  // Pressed here: it stays as it was left, also once nothing in it can go on anymore.
  const [endedChoice, setEndedChoice] = useState<boolean | null>(null);
  const endedOpen = endedChoice ?? (opened.includes("ended") || continuable.length > 0);
  const toggleEnded = () => {
    setEndedChoice(!endedOpen);
    if (opened.includes("ended") === endedOpen) toggle("ended");
  };
  const continueEnded = (runIds: string[]) => {
    setEndedChoice(true);
    // Not `mutate`'s own callback: it says nothing once the person left the list.
    void goOn.mutateAsync(runIds).catch(failed);
  };
  const rowNow = (task: ManagedTask) => (showsSeconds(task, now) ? now : minuteNow);
  const rows = (list: ManagedTask[]) =>
    list.map((task, i) => (
      <Animated.View key={task.runId} {...fade} layout={layout}>
        <TaskRow
          task={task}
          state={rowState(task, stopping)}
          face={faces}
          live={i < LIVE_ROWS}
          now={rowNow(task)}
          meId={meId}
          okWhat={okWhat.get(task.runId) ?? null}
        />
      </Animated.View>
    ));
  const later = by.later.length + returns.length;
  const { side } = useRowSize();
  return (
    <>
      {by.you.length > 0 ? (
        <Animated.View {...fade} layout={layout}>
          <SectionHeader title={t("mobile.taskManager.sections.you")} count={by.you.length} />
          {rows(by.you)}
        </Animated.View>
      ) : null}
      {by.working.length > 0 ? (
        <Animated.View {...fade} layout={layout}>
          <SectionHeader title={t("mobile.taskManager.sections.working")} count={by.working.length} />
          {rows(by.working)}
        </Animated.View>
      ) : null}
      {later > 0 ? (
        <Animated.View {...fade} layout={layout}>
          <SectionHeader title={t("mobile.taskManager.sections.later")} count={later} />
          {/* Why its line waits, said once: a busy computer (its line opens in a sheet), a plan or budget's limit. */}
          {busy.map((m) => (
            <BusyLine key={m.id} computer={m} />
          ))}
          <WaitLines tasks={by.later} now={minuteNow} />
          {rows(by.later)}
          {returns.map((r) => (
            <Animated.View key={r.messageId} {...fade} layout={layout}>
              <ReturnRow item={r} face={faces} now={minuteNow} />
            </Animated.View>
          ))}
        </Animated.View>
      ) : null}
      {/* The same folding header as the other lists' sections (title, count, the chevron at the right); only for what
          ended, an empty fold would open on nothing. */}
      {endedRows.length > 0 ? (
        <Animated.View {...fade} layout={layout}>
          <CollapsibleSection
            title={t(ended.some(earlier) ? "missions.list.ended" : "taskManager.ended.title")}
            collapsed={!endedOpen}
            onToggle={toggleEnded}
          >
            {continuable.length > 1 ? (
              <View style={[styles.all, { paddingHorizontal: side }]}>
                <Button
                  variant="primary"
                  size="sm"
                  label={t("issues.now.continueAllCount", { count: continuable.length })}
                  loading={going !== null && going.length > 1}
                  disabled={going !== null}
                  onPress={() => continueEnded(continuable)}
                />
              </View>
            ) : null}
            {endedRows.slice(0, most).map((e) => (
              <Animated.View key={e.key} {...fade} layout={layout}>
                {e.task ? (
                  <EndedRow task={e.task} face={faces} meId={meId} going={going} onContinue={continueEnded} />
                ) : e.canceled ? (
                  <CanceledReturnRow item={e.canceled} face={faces} meId={meId} />
                ) : null}
              </Animated.View>
            ))}
          </CollapsibleSection>
        </Animated.View>
      ) : null}
    </>
  );
}

/** It ended before today. */
const earlier = (task: EndedTask) => daysBetween(task.finishedAt, new Date()) > 0;

/** "O computador do escritório está ocupado. Ver fila": over "Mais tarde", its line opens in a sheet (`QueueSheet`). */
function BusyLine({ computer }: { computer: ComputerSummary }) {
  const { t } = useTranslation();
  const openQueue = useOpenQueue();
  const { side } = useRowSize();
  return (
    <Pressable onPress={() => openQueue(computer.id)} accessibilityRole="link" hitSlop={slopOf(26)}>
      <Text variant="small" tone="muted" style={[LIST_PREVIEW, styles.why, { paddingHorizontal: side }]}>
        {t("mobile.taskManager.computerBusy", { name: computer.name })}{" "}
        <Text variant="small" tone="ink" style={styles.semibold}>
          {keepWhole(t("taskManager.queue.see"))}
        </Text>
      </Text>
    </Pressable>
  );
}

/**
 * A row, as any list's (`ListRow`): its agent's face (with `face`; in its aura while it works), the title and its
 * time, a line each, and under them how it stands, its mark first. It is quiet, and in the ink when it wants something
 * of the reader (`calls`), as in Conversas.
 */
function StandsRow({
  agentId,
  face,
  working = false,
  live = false,
  title,
  time,
  mark,
  words,
  calls = false,
  opens = true,
  action,
  onPress,
  said,
}: {
  agentId: string;
  face: boolean;
  working?: boolean;
  live?: boolean;
  title: string;
  time: string | null;
  mark?: ReactNode;
  words: string;
  calls?: boolean;
  /** It opens a screen of its own (a task's); a return's row opens its sheet. */
  opens?: boolean;
  /** Its button at the row's end, or under the words when the letters are large (`under`). */
  action?: ((under: boolean) => ReactNode) | null;
  onPress: () => void;
  /** What VoiceOver reads for the row. */
  said: string;
}) {
  const { avatar, inset, side } = useRowSize();
  const fontScale = useFontScale();
  const row = (
    <ListRow
      {...(face
        ? {
            leading: (
              <OpensAgent agentId={agentId}>
                <Face who={{ type: "agent", id: agentId }} size={avatar} mode={working ? "run" : "idle"} live={live} />
              </OpensAgent>
            ),
          }
        : {})}
      title={title}
      time={time}
      sub={
        // Beside a button the words have less room, and end with when it stopped.
        <MarkedLine mark={mark} tone={calls ? "ink" : "muted"} lines={rowLines(fontScale, action ? 2 : 1)}>
          {words}
        </MarkedLine>
      }
      opens={opens}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={said}
    />
  );
  if (!action) return row;
  // Beside large letters the button would leave the title a few of them: it goes under the words.
  return fontScale > CHROME_MAX_SCALE ? (
    <View>
      {row}
      <View style={[styles.under, { paddingLeft: face ? inset : side, paddingRight: side }]}>{action(true)}</View>
    </View>
  ) : (
    <View style={[styles.withAction, { paddingRight: side }]}>
      <View style={[styles.beside, { marginRight: SPACE[3] - side }]}>{row}</View>
      {action(false)}
    </View>
  );
}

/**
 * A task's mark on its second line: the agent's orbit while it works where no face leads the row (an agent's own
 * tasks; with its face, the face's aura says it: ADR 0084 §26), the stop's square while it stops.
 */
function lineMark(tone: LineTone, color: AgentColorName, face: boolean): ReactNode {
  if (tone === "working") return face ? null : <PixelOrbit color={color} size={MARK} />;
  if (tone === "stopping") return <PixelStopped size={MARK - 2} />;
  return null;
}

/**
 * A task: its face (in its aura while it works), its title and time, how it stands ("Quer seu ok", "Theo pediu ·
 * desenhando a capa", "Na fila"). It opens its own screen, where it is said whole and where it is stopped.
 */
const TaskRow = memo(function TaskRow({
  task,
  state,
  face,
  live,
  now,
  meId,
  okWhat,
}: {
  task: ManagedTask;
  state: RowState;
  face: boolean;
  live: boolean;
  now: number;
  meId: string | null;
  okWhat: string | null;
}) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const color = useAgentColor(task.agentId);
  const title = taskTitle(t, task);
  const line = taskLine(t, i18n.language, task, state, {
    meId,
    agentName: (id) => dir.anyAgent(id)?.name,
    now,
    okWhat,
  });
  // A clock while it works, how long it has waited on you; what comes later has no time of its own yet.
  const time = line.tone === "working" || line.tone === "you" ? taskTime(t, task, now) : null;
  return (
    <StandsRow
      agentId={task.agentId}
      face={face}
      working={line.tone === "working"}
      live={live}
      title={title}
      time={time}
      mark={lineMark(line.tone, color, face)}
      words={line.text}
      calls={line.tone === "you"}
      onPress={() => router.push(taskScreenHref(task.runId))}
      said={[title, line.text, time].filter(Boolean).join(", ")}
    />
  );
});

/**
 * One that ended: "Terminou", "Não conseguiu", "Você parou" with its mark, and when (the day, for one from before
 * today). It opens its screen too. One that a lack of credit stopped has Continue at its end, and when under its title.
 */
function EndedRow({
  task,
  face,
  meId,
  going,
  onContinue,
}: {
  task: EndedTask;
  face: boolean;
  meId: string | null;
  /** The ones being continued now: one press at a time. */
  going: readonly string[] | null;
  onContinue: (runIds: string[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const when = useWhen();
  const title = taskTitle(t, task);
  const how = endedText(t, task, meId, (id) => dir.nameOf({ type: "agent", id }) || undefined);
  const state = endedState(task);
  const at = earlier(task) ? dayLabel(t, i18n.language, task.finishedAt) : when.time(task.finishedAt);
  const goesOn = task.canContinue === true;
  return (
    <StandsRow
      agentId={task.agentId}
      face={face}
      title={title}
      time={goesOn ? null : at}
      action={
        goesOn
          ? (under) => (
              <Button
                variant="secondary"
                size="sm"
                label={t("common.continue")}
                hint={title}
                centered={!under}
                loading={going?.includes(task.runId)}
                disabled={going !== null}
                onPress={() => onContinue([task.runId])}
              />
            )
          : null
      }
      mark={<EndMark state={state} />}
      // Beside its button, the reason has one line: the day stays, today's hour is only said.
      words={goesOn && earlier(task) ? `${how} · ${at}` : how}
      calls={state === "failed"}
      onPress={() => router.push(taskScreenHref(task.runId))}
      said={[title, how, at].join(", ")}
    />
  );
}

/**
 * A return an agent set (ADR 0037): her words, when it comes and where ("Volta às 18:00 · #vendas"). A tap or a long
 * press opens its sheet (`ReturnSheet`): a return has no screen of its own.
 */
const ReturnRow = memo(function ReturnRow({
  item,
  face,
  now,
}: {
  item: PendingReturn;
  face: boolean;
  /** The minute's time: the row says a time of day. */
  now: number;
}) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const sheet = useSheet();
  const agent = dir.nameOf({ type: "agent", id: item.agentId });
  const where = returnPlace(t, item);
  const words = item.held
    ? t("threads.status.input")
    : [t("taskManager.wait.back", { when: returnWhen(t, i18n.language, item.at, now) }), where]
        .filter(Boolean)
        .join(" · ");
  const time = item.held ? null : returnClock(t, i18n.language, item.at, now);
  const open = () => {
    // The sheet says how long is left from the moment it opens: the row's time moves once a minute.
    const at = Date.now();
    const whenAt = item.held ? t("threads.status.input") : returnWhen(t, i18n.language, item.at, at, true);
    const soon = item.held
      ? null
      : t("followUps.inTime", { time: formatLineTime(i18n.language, Math.max(1000, Date.parse(item.at) - at)) });
    sheet.open(
      <ReturnSheet
        item={item}
        line={[agent, where].filter(Boolean).join(" · ")}
        when={[whenAt, soon].filter(Boolean).join(" · ")}
        onOpen={() => router.push(chatHref(item.channelId, item.threadId, item.replyMessageId))}
      />,
    );
  };
  return (
    <StandsRow
      agentId={item.agentId}
      face={face}
      title={item.about}
      time={time}
      words={words}
      opens={false}
      onPress={open}
      said={[item.about, agent, words].filter(Boolean).join(", ")}
    />
  );
});

/** A return that won't come, among what ended today: who canceled it (nobody: its time found it couldn't). */
function CanceledReturnRow({ item, face, meId }: { item: CanceledReturn; face: boolean; meId: string | null }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const dir = useDirectory();
  const sheet = useSheet();
  const agent = dir.nameOf({ type: "agent", id: item.agentId });
  const how = returnCanceledText(t, item, meId, agent);
  const at = returnClock(t, i18n.language, item.at, Date.parse(item.canceledAt));
  const open = () =>
    sheet.open(
      <ReturnSheet
        item={item}
        line={[agent, returnPlace(t, item)].filter(Boolean).join(" · ")}
        when={`${how} · ${at}`}
        onOpen={() => router.push(chatHref(item.channelId, item.threadId))}
      />,
    );
  return (
    <StandsRow
      agentId={item.agentId}
      face={face}
      title={item.about}
      time={at}
      mark={<Icon name="clock" size={MARK} color={c.faint} />}
      words={how}
      opens={false}
      onPress={open}
      said={[item.about, how, at].join(", ")}
    />
  );
}

/**
 * A return's sheet, where its row's words are whole: her words, whose and where, when it comes or how it ended, then
 * "Abrir na conversa" and, for who may, "Cancelar retorno". While that goes its spinner shows and the rest waits.
 * Done, the sheet closes.
 */
function ReturnSheet({
  item,
  line,
  when,
  onOpen,
}: {
  item: PendingReturn | CanceledReturn;
  /** "Ada · #vendas". */
  line: string;
  /** "Às 00:32 · em 33 min", "Esperando uma resposta", "Retorno cancelado por Ana · 00:32". */
  when: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const toast = useToast();
  const sheet = useSheet();
  const cancel = useCancelFollowUp(useOrgId());
  const going = cancel.isPending;
  const items: ActionItem[] = [
    {
      key: "open",
      icon: "chat",
      label: t("taskManager.actions.open"),
      disabled: going,
      onPress: () => {
        sheet.close();
        onOpen();
      },
    },
    ...("canCancel" in item && item.canCancel
      ? [
          {
            key: "cancel",
            icon: "x" as const,
            label: t("followUps.cancel"),
            danger: true,
            ...(going
              ? { trailing: <ActivityIndicator size="small" color={c.muted} /> }
              : {
                  onPress: () =>
                    cancel.mutate(
                      { channelId: item.channelId, messageId: item.messageId },
                      {
                        onSuccess: () => sheet.close(),
                        onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
                      },
                    ),
                }),
          },
        ]
      : []),
  ];
  return (
    <>
      {/* No leading face: her words take the sheet's width (her name is under them). */}
      <SheetTitle title={item.about} subtitle={`${line}\n${when}`} />
      <ActionList items={items} />
    </>
  );
}

/** A mark before what a row's second line says. */
const MARK = 12;

const styles = StyleSheet.create({
  semibold: { fontWeight: weights.semibold },
  // A row and the button at its end.
  withAction: { flexDirection: "row", alignItems: "center" },
  beside: { flex: 1, minWidth: 0 },
  // From where the row's words start.
  under: { alignItems: "flex-start", paddingBottom: SPACE[3] },
  // "Continue all", over the rows it takes on.
  all: { alignItems: "flex-start", paddingBottom: SPACE[2] },
  // Said once over "Mais tarde"'s rows.
  why: { paddingBottom: SPACE[1] },
});
