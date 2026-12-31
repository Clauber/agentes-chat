import { type Routine, useRoutineRuns, useRoutines } from "@agenteschat/client";
import { mayAsk, opensDetails } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { isGitHubPrEvent } from "@agenteschat/client/lib/routine-github";
import { scriptChoices } from "@agenteschat/client/lib/routine-script";
import {
  busyOnComputer,
  eventWebhook,
  isRunAtWork,
  routineChannelOf,
  runsPerDay,
} from "@agenteschat/client/lib/routine-view";
import { hookAccessKey } from "@agenteschat/client/lib/routines";
import { nextOccurrences } from "@agenteschat/ui/recurrence";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  DOCK,
  Dock,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  PAGE_X,
  SCREEN_X,
  Text,
  textLineOf,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { useFontScale } from "@/ui/text-scale";
import { Folds } from "../chat/FoldedBody";
import { MissingScreen } from "../dashboards/parts";
import { chatHref, widgetHref } from "../links/logic";
import { Gap } from "../settings/parts";
import { useAskGlass } from "../shared/AskGlass";
import { useDirectory, useEdition, useNamesComputers, useNow, useOrgId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack, useLatest } from "../shared/parts";
import { SheetHostProvider } from "../shared/SheetHost";
import { usePicked } from "../shared/usePicked";
import { useSayToAgent } from "../shared/useSayToAgent";
import { EventWebhookSetup } from "./EventWebhookSetup";
import {
  editRoutineHref,
  useFailed,
  useMyZone,
  useNextText,
  useRoutineControls,
  useRoutineMenu,
  useSay,
  useWorkingPoll,
} from "./hooks";
import {
  draftChanges,
  draftOf,
  hasFired,
  isAtWork,
  isDoneOnce,
  isReminder,
  type RoutineDraft,
  routineTitle,
  zoneOf,
} from "./logic";
import { RoutineRuns } from "./RoutineRuns";
import { RoutineHabitPermission, RoutineScriptRecord } from "./RoutineScript";
import { RoutineSentence } from "./RoutineSentence";
import { AheadRow, useRoutineSettings } from "./RoutineSettings";
import { useRunNow, useStanding } from "./RoutineStanding";
import { toApiRule } from "./rule";
import { useRoutineSentence } from "./useRoutineSentence";
import { WebhookCard } from "./WebhookCard";

/**
 * One routine (`/routines/<id>`), a page (ADR 0339): it reads as one sentence, each part of which is pressed to change it
 * and saved as it is picked, then when it runs next, how it stands with its switch, and "Rodar agora"; then what came of
 * its last runs, what its agent was asked to do, and what it runs with. The glass at its foot asks its agent for what no
 * press here does. It comes from the list (there is no single-routine endpoint).
 */
export function RoutineScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const routines = useRoutines(useOrgId());
  const r = routines.data?.find((x) => x.id === id);
  if (r)
    return (
      <SheetHostProvider>
        <RoutinePage routine={r} refetch={routines.refetch} />
      </SheetHostProvider>
    );
  return (
    <MissingScreen
      title={t("routines.panel.eyebrow")}
      state={routines.isLoading ? "loading" : routines.isError && !routines.data ? "failed" : "gone"}
      onRetry={() => void routines.refetch()}
      gone={t("routines.notFound")}
    />
  );
}

function RoutinePage({ routine: r, refetch }: { routine: Routine; refetch: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const say = useSay();
  const scale = useFontScale();
  const controls = useRoutineControls(r);
  const runs = useRoutineRuns(orgId, r.id);
  const nextText = useNextText();
  const at = new Date(useNow(60_000));
  const { refetch: again } = runs;
  const reload = useCallback(() => Promise.all([refetch(), again()]), [refetch, again]);
  const pull = usePullRefresh(reload);
  useWorkingPoll(isAtWork(r), reload);

  const agentName = dir.nameOf({ type: "agent", id: r.agentId });
  const title = routineTitle(r, "details");
  const fired = hasFired(r);
  const reminder = isReminder(r);
  // A widget's routine is changed from its widget, and one that already ran only as a whole (`useRoutineMenu`).
  const changes = r.canManage && r.target.type !== "widget";
  const list = runs.data ?? r.recentRuns;
  const works = list.find((x) => isRunAtWork(x.status, x.code)) ?? null;

  const { draft, next, sentence } = useSavedSentence(r, controls, changes && !fired, at);
  const openInChat = useOpensWhere(r);
  const menu = useRoutineMenu(
    r,
    goBack,
    openInChat && r.target.type !== "widget"
      ? [{ icon: "chat", sf: "bubble.left", label: t("routines.openInChat"), onPress: openInChat }]
      : [],
  );
  const presses = {
    // What it speaks of opens, for who only reads it.
    ...(opensDetails(dir.agentById.get(r.agentId))
      ? { agent: { label: t("routines.panel.who"), onPress: () => router.push(`/agent/${r.agentId}` as never) } }
      : {}),
    ...(openInChat ? { where: { label: t("routines.panel.where"), onPress: openInChat } } : {}),
    ...sentence.presses,
  };
  // It says when it runs next while a run works too: what the run does stands in the place of "Rodar agora".
  const nextLine = nextText({ ...r, state: "active", nextRunAt: next }, at);
  const selfHost = useEdition() === "selfhost";
  const namesComputer = useNamesComputers();
  const perDay = r.trigger.type === "schedule" ? runsPerDay(r.trigger.rule ?? null, r.trigger.cron) : 0;
  const busy = r.active ? busyOnComputer(r.brain, perDay, { selfHost, namesComputer }) : null;

  const standing = useStanding(r, controls, works, runs.data?.[0]);
  const runNow = useRunNow(r, controls);
  const settings = useRoutineSettings(r);
  const glass = useRoutineGlass(r);
  const hook = r.trigger.type === "event" ? eventWebhook(r.trigger.event) : null;
  const unset =
    hook && !isDoneOnce(r) && r.trigger.type === "event"
      ? !isGitHubPrEvent(r.trigger.event) || r.state === "needs_webhook"
      : false;
  const record = r.scriptsAllowed && scriptChoices(r)?.script;
  return (
    <PaperScreen
      title={title}
      {...(menu ? { actions: [menu] } : {})}
      pull={pull}
      dock={<Dock shape={glass ? (glass.shape ?? glass.rest()) : null} />}
      dockHeight={glass ? DOCK.height : 0}
    >
      <View style={styles.says}>
        <RoutineSentence pieces={sentence.pieces} presses={presses} agentId={draft.agentId} />
        {nextLine || busy ? (
          <Text variant="small" tone="muted">
            {[nextLine, busy ? say(busy) : null].filter(Boolean).join("\n")}
          </Text>
        ) : null}
      </View>
      {standing || runNow ? (
        <View style={styles.acts}>
          {standing}
          {runNow}
        </View>
      ) : null}
      {hook && unset ? (
        <View style={styles.cards}>
          <EventWebhookSetup provider={hook} />
        </View>
      ) : null}
      {r.trigger.type === "webhook" ? (
        <View style={styles.cards}>
          {r.canManage ? (
            <WebhookCard routine={r} runs={list} />
          ) : (
            <>
              <GroupedHeader>{t("routines.form.kind.webhook")}</GroupedHeader>
              <GroupedFooter>
                {t("common.joinSentences", { a: t("routines.webhook.hidden"), b: t(hookAccessKey(r)) })}
              </GroupedFooter>
            </>
          )}
        </View>
      ) : null}
      {/* A reminder is its agent's message at an hour: it has no runs. */}
      {reminder && list.length === 0 ? null : (
        <RoutineRuns
          routine={r}
          runs={list.filter((x) => !isRunAtWork(x.status, x.code))}
          loading={runs.isLoading}
          none={t("routines.noRuns")}
        />
      )}
      <View style={styles.cards}>
        <GroupedHeader
          {...(changes
            ? {
                aside: (
                  <Button
                    variant="text"
                    size="sm"
                    label={t("routines.edit")}
                    onPress={() => router.push(editRoutineHref(r.id))}
                  />
                ),
              }
            : {})}
        >
          {t("routines.panel.what", agentGrammar(agentName))}
        </GroupedHeader>
      </View>
      <View style={styles.text}>
        {r.canSeeDetails && r.prompt !== null ? (
          <Folds id={`routine:${r.prompt}`} height={TEXT_LINES * textLineOf("body", scale).height}>
            <Text variant="body" selectable>
              {r.prompt}
            </Text>
          </Folds>
        ) : (
          <Text variant="small" tone="muted">
            {t("routines.detailsHidden")}
          </Text>
        )}
      </View>
      <View style={styles.cards}>
        {r.ahead && r.ahead.length > 0 ? (
          <>
            <GroupedHeader>{t("routines.panel.ahead")}</GroupedHeader>
            <GroupedList>
              {r.ahead.map((a) => (
                <AheadRow key={a.id} action={a} routine={r} />
              ))}
            </GroupedList>
            <GroupedFooter>{t("routines.ahead.hint")}</GroupedFooter>
          </>
        ) : null}
        {settings ? (
          <>
            <Gap />
            {settings}
          </>
        ) : null}
        {/* Its habit (ADR 0317): whether it may be one, and what it has done. */}
        <RoutineHabitPermission
          routine={r}
          agent={agentName}
          disabled={controls.action.isPending}
          onChange={controls.allowHabits}
          record={
            record ? (
              <RoutineScriptRecord key="record" routine={r} title={title} agent={agentName} controls={controls} />
            ) : null
          }
        />
      </View>
    </PaperScreen>
  );
}

/**
 * Its sentence over what is saved, or what was just picked until its save ends, and when it runs next by it. `changes`:
 * whether its parts are pressed to change it.
 */
function useSavedSentence(
  r: Routine,
  controls: ReturnType<typeof useRoutineControls>,
  changes: boolean,
  now: Date,
): { draft: RoutineDraft; next: string | null; sentence: ReturnType<typeof useRoutineSentence> } {
  const failed = useFailed();
  const myZone = useMyZone();
  const kept = draftOf(r, zoneOf(r) || myZone);
  const { picked, save } = usePicked<RoutineDraft>();
  const draft = picked ?? kept;
  const ruled = (d: RoutineDraft) => JSON.stringify(toApiRule(d.rule));
  const change = useLatest((patch: Partial<RoutineDraft>) => {
    const next = { ...draft, ...patch };
    const patched = draftChanges(r, next, ruled(kept), ruled(next) !== ruled(kept));
    if (Object.keys(patched).length === 0) return;
    save(next, () => controls.action.mutateAsync({ type: "update", id: r.id, patch: patched })).catch(failed);
  });
  const sentence = useRoutineSentence({
    routine: r,
    draft,
    change: changes ? change : null,
    onWay: (way) => router.push(`${editRoutineHref(r.id)}&when=${way}` as never),
    onWhole: () => router.push(editRoutineHref(r.id) as never),
    onTold: () => controls.tellThere(false),
  });
  const moved = picked !== null && picked.kind === "schedule" && ruled(picked) !== ruled(kept);
  const next = moved ? (nextOccurrences(picked.rule, now, 1)[0]?.toISOString() ?? null) : r.nextRunAt;
  return { draft, next, sentence };
}

/** Opens where it delivers, when that is a conversation the phone has (a channel, a thread) or its widget (ADR 0135). */
function useOpensWhere({ target }: Routine): (() => void) | null {
  const channelId = routineChannelOf(target);
  if (target.type === "widget") return () => router.push(widgetHref(target.widgetId, target.dashboardId));
  if (!channelId) return null;
  return () => router.push(chatHref(channelId, target.type === "conversation" ? target.threadId : null));
}

/** The glass at its foot: it asks its agent, in one's own conversation with them, with the routine's name before the words. */
function useRoutineGlass(r: Routine) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const say = useSayToAgent();
  const agent = useDirectory().agentById.get(r.agentId);
  const named = agentGrammar(agent?.name ?? "");
  const glass = useAskGlass({
    agent: agent && mayAsk(org, agent) ? agent : null,
    hint: t("mobile.live.dock.ask", named),
    short: t("mobile.live.dock.askShort"),
    keep: `ask:routine:${r.id}`,
    send: (words) => say(r.agentId, t("mobile.routines.askAbout", { name: routineTitle(r, "details"), text: words })),
  });
  return r.target.type === "widget" ? null : glass;
}

/** What its agent was asked to do, folded past these many lines. */
const TEXT_LINES = 6;
const styles = StyleSheet.create({
  says: { paddingHorizontal: PAGE_X, paddingTop: SPACE[2], gap: SPACE[4] },
  acts: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[6], gap: SPACE[2] },
  cards: { paddingHorizontal: SCREEN_X },
  text: { paddingHorizontal: PAGE_X },
});
