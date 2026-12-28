import {
  opensComputer,
  useAllowWidget,
  useAskWidgetChange,
  useBuildOnceAi,
  useDesktopStatus,
  useUpdateWidget,
  useWidgetLacksAi,
  widgetAllowWords,
  widgetCardStatus,
  widgetWaitFix,
  widgetWaiting,
} from "@agenteschat/client";
import { managesAgent, mayAsk } from "@agenteschat/client/lib/audience";
import { isGone } from "@agenteschat/client/lib/errors";
import { joinNames, upcomingAt } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { excerpt } from "@agenteschat/client/lib/text";
import { useNavigation, useRoute } from "expo-router";
import { type ReactElement, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import {
  confirmAction,
  DOCK,
  Dock,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  type HeaderMenuItem,
  Icon,
  PageChip,
  Text,
  usePulse,
} from "@/ui";
import { router } from "@/ui/navigation";
import { PAGE_X } from "@/ui/page";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { openAgentEdit } from "../agents/AgentEditScreen";
import { agentHref } from "../agents/split";
import { openAgentAi } from "../ai/AgentAiScreen";
import { openComputer } from "../computer/open";
import { useHomeWidgetItem } from "../home-widgets/HomeWidgetTray";
import { routeUnder } from "../links/landing";
import { boardHref, routineHref } from "../links/logic";
import { useFailed } from "../routines/hooks";
import { moreAction } from "../settings/parts";
import { useAskGlass } from "../shared/AskGlass";
import { AgentFace } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useDirectory, useOwnsAgent, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack, successHaptic } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { AlertTray } from "./AlertTray";
import { useCustomHandlers } from "./custom-actions";
import { lastBoardOf, useAgentLook, useOneWidget, useWidgetAiWay, useWidgetWords } from "./hooks";
import { boardRoute, HOME, overItsBoard, shownWidgetTitle, type WidgetHere } from "./logic";
import { MissingScreen, useSchedulePick } from "./parts";
import { useWidgetActs } from "./useWidgetActs";
import { WidgetUpdates } from "./WidgetUpdates";
import { WIDGET_CORNERS, WidgetCard } from "./WidgetView";

/** The face of who looks after it, in its chip. */
const FACE = 22;
/** How much of what it warns about its chip says, and of why it didn't update the row over its way out. */
const ALERT = 40;
const REASON = 180;
/** The words of a change its agent takes (the server's own limit). */
const CHANGE_MAX = 1000;
/** A widget on its way, about as tall as one with a chart. */
const BONE = 220;

/**
 * One widget (ADR 0135, 0339): its name, when it last updated and when again, over what it shows. What one changes most
 * are its chips, how often it updates and what it warns about, beside who looks after it and the board it stands on.
 * Under the widget, what keeps it from updating with the way out of it, then what its latest updates brought and where
 * its agent reads.
 *
 * Its glass asks that agent for a change in one's own words. The widget is redone in place, so the glass says so and has
 * nowhere to lead.
 */
export function WidgetScreen({ id }: { id: string }) {
  return (
    <SheetHostProvider>
      <OneWidget id={id} />
    </SheetHostProvider>
  );
}

function OneWidget({ id }: { id: string }) {
  const { t } = useTranslation();
  const { widget, error, refetch } = useOneWidget(id);
  // Taken out from here, the page is on its way back: it doesn't say so of itself.
  const out = useRef(false);
  const gone = isGone(error) && !out.current;
  if (gone || (!widget && error))
    return (
      <MissingScreen
        title=""
        state={gone ? "gone" : "failed"}
        onRetry={() => void refetch()}
        gone={t("dashboards.errors.widgetNotFound")}
      />
    );
  if (!widget)
    return (
      <PaperScreen title="">
        <Bone />
      </PaperScreen>
    );
  return (
    <Shown
      widget={widget}
      error={error}
      refetch={refetch}
      onOut={() => {
        out.current = true;
        goBack();
      }}
    />
  );
}

/** A widget on its way, for a page opened from a notice: from its board it is there at once. */
function Bone() {
  const { plate } = useColors();
  const pulse = usePulse();
  return (
    <View style={styles.card} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={[WIDGET_CORNERS, { height: BONE, backgroundColor: plate }, pulse]} />
    </View>
  );
}

function Shown({
  widget: w,
  error,
  refetch,
  onOut,
}: {
  widget: WidgetHere;
  error: unknown;
  refetch: () => Promise<unknown>;
  /** It was taken out from here. */
  onOut: () => void;
}) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const dir = useDirectory();
  const { ago, now, locale } = useWidgetWords();
  const acts = useWidgetActs();
  const pull = usePullRefresh(refetch);
  useBuildOnceAi(orgId, w, w.canEdit);
  const needsAi = useWidgetLacksAi(orgId, w);
  // A custom widget's buttons and ticks work here (ADR 0324 §5).
  const custom = useCustomHandlers(w);
  const title = shownWidgetTitle(w.title, w.kind, (k) => t(k));
  const name = useAgentLook(w.agentId).name || t("channel.unknownAgent");
  const status = widgetCardStatus(w, now);
  const busy = status === "building" || status === "updating";

  const next = w.nextRunAt && Date.parse(w.nextRunAt) > now ? w.nextRunAt : null;
  const fresh = !w.refreshedAt
    ? undefined
    : next
      ? t("mobile.dashboards.widget.fresh", {
          ago: ago(w.refreshedAt),
          next: upcomingAt(t, locale, next, new Date(now)),
        })
      : t("aiAccounts.usage.updated", { ago: ago(w.refreshedAt) });

  const onScreen = useHomeWidgetItem(w);
  const { edit, refresh, remove } = acts.items(w, { board: boardRoute(w.dashboard), gone: onOut });
  const items: (HeaderMenuItem | false | null)[] = [
    w.canEdit && edit,
    onScreen,
    Boolean(w.routineId) &&
      w.schedule !== "manual" && {
        icon: "clock",
        sf: "clock",
        label: t("channel.routineTagTip"),
        onPress: () => router.push(routineHref(w.routineId)),
      },
    w.canEdit && remove,
  ];
  const more = moreAction(
    title,
    items.filter((i) => i !== false && i !== null),
    { label: t("widgets.menu.label"), cancel: t("mobile.common.cancel") },
  );

  const agent = dir.agentById.get(w.agentId);
  const change = useAskWidgetChange(orgId);
  const ask = useAskGlass({
    agent: w.canEdit && agent && mayAsk(org, agent) ? agent : null,
    allowed: w.canEdit,
    hint: t("mobile.live.dock.ask", agentGrammar(name)),
    short: t("mobile.live.dock.askShort"),
    keep: `ask:widget:${w.id}`,
    most: CHANGE_MAX,
    said: t("widgets.panel.sent", { name }),
    send: (text) => change.mutateAsync({ widgetId: w.id, text }).then(() => ({ how: "sent" })),
  });
  const glass = ask ? (ask.shape ?? ask.rest()) : null;

  return (
    <PaperScreen
      title={title}
      subtitle={fresh}
      chips={<Chips widget={w} name={name} />}
      pull={pull}
      actions={[...(w.canEdit ? [{ ...refresh, disabled: busy }] : []), ...(more ? [more] : [])]}
      dock={<Dock shape={glass} />}
      dockHeight={glass ? DOCK.height : 0}
    >
      <View style={styles.card}>
        <WidgetCard
          big
          // Its name is the page's: the card under it draws the data alone.
          head={null}
          widget={{
            title: w.title,
            kind: w.kind,
            spec: w.spec,
            status: w.status,
            agentId: w.agentId,
            refreshedAt: w.refreshedAt,
            schedule: w.schedule,
            w: 8,
            needsAi,
            wait: w.wait,
            step: w.step ?? null,
            look: w.look ?? null,
            lastRun: w.lastRun ?? null,
          }}
          custom={custom}
        />
      </View>
      <WayOut widget={w} name={name} needsAi={needsAi} refreshing={acts.refreshing} onRefresh={() => acts.refresh(w)} />
      {error && !w.history ? <LoadFailed error={error} onRetry={() => void refetch()} /> : <WidgetUpdates widget={w} />}
      {w.sources.length > 0 ? (
        <>
          <View style={styles.heading}>
            <GroupedHeader>{t("widgets.panel.reads", { name })}</GroupedHeader>
          </View>
          <Text variant="body" style={styles.words}>
            {joinNames(w.sources, t)}
          </Text>
        </>
      ) : null}
    </PaperScreen>
  );
}

/**
 * Who looks after it, how often it updates, what it warns about and the board it stands on, unless that is the page one
 * goes back to. For who may change it, the second lists the others at the finger and the third opens its tray. What
 * they change shows on them.
 */
function Chips({ widget: w, name }: { widget: WidgetHere; name: string }) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const dir = useDirectory();
  const sheet = useSheet();
  const failed = useFailed();
  const update = useUpdateWidget(orgId);
  const navigation = useNavigation();
  const { key } = useRoute();
  const board = boardRoute(w.dashboard);
  const [behind] = useState(() =>
    overItsBoard(routeUnder(navigation.getState(), key)?.name, board, lastBoardOf(orgId)),
  );
  const { enabled, condition } = w.alert;
  const alert = enabled
    ? condition
      ? t("widgets.alert.line", { condition })
      : t("widgets.alert.lineAny")
    : w.canEdit
      ? t("widgets.alert.none")
      : null;
  const often = useSchedulePick();
  const pickSchedule = async () => {
    const schedule = await often.pick(w.schedule);
    if (schedule) update.mutateAsync({ widgetId: w.id, schedule }).then(successHaptic, failed);
  };
  return (
    <>
      <PageChip
        label={name}
        said={t("widgets.panel.caresFor", { name })}
        leading={<AgentFace agentId={w.agentId} size={FACE} live={false} />}
        onPress={dir.agentById.has(w.agentId) ? () => router.push(agentHref(w.agentId)) : undefined}
      />
      <PageChip
        label={t(`widgets.schedulesShort.${w.schedule}`)}
        said={often.said(w.schedule)}
        leading={(color) => <Icon name="clock" size={18} color={color} />}
        onPress={w.canEdit ? () => void pickSchedule() : undefined}
      />
      {alert ? (
        <PageChip
          label={excerpt(alert, ALERT)}
          said={alert}
          leading={(color) => <Icon name="bell" size={18} color={color} />}
          onPress={w.canEdit ? () => sheet.open(<AlertTray widget={w} />) : undefined}
        />
      ) : null}
      {behind ? null : (
        <PageChip
          label={board === HOME ? t("dashboards.home") : w.dashboard.title}
          leading={(color) => <Icon name={board === HOME ? "home" : "chart"} size={18} color={color} />}
          onPress={() => router.push(boardHref(board))}
        />
      )}
    </>
  );
}

const FIX = {
  openComputer: { icon: "laptop", go: openComputer },
  raiseBudget: { icon: "wallet", go: openAgentEdit },
} as const;
/** The others are about the AI its agent thinks with. */
const FIX_AI = { icon: "brain", go: openAgentAi } as const;

/**
 * What keeps it from updating, with what this person may do about it. The card says that it couldn't, or what it waits
 * for: here is why, and the way out. No AI to build with: connect one, or who can. A permission it lacks and this person
 * may give, or another try. A wait ends sooner with the agent's budget, its AI or its computer. Null with none of it.
 */
function WayOut({
  widget: w,
  name,
  needsAi,
  refreshing,
  onRefresh,
}: {
  widget: WidgetHere;
  name: string;
  needsAi: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}): ReactElement | null {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const dir = useDirectory();
  const failed = useFailed();
  const { failure, now } = useWidgetWords();
  const allow = useAllowWidget(orgId);
  const aiWay = useWidgetAiWay(needsAi ? w.agentId : null, w.failure?.detail);
  // Its owner, or one who holds the role that answers for it (ADR 0085, addendum of 2026-11-21).
  const owner = useOwnsAgent()(dir.anyAgent(w.agentId));
  const waiting = widgetWaiting(w, now);
  // A refresh held by its plan or budget goes on now, for who may ask it to.
  const held = waiting?.code === "usage_pause" && w.canEdit ? waiting : null;
  const fix =
    waiting && !held ? widgetWaitFix(waiting, { admin: managesAgent(dir.agentById.get(w.agentId)), owner }) : null;
  const watches = opensComputer(useDesktopStatus(orgId, w.agentId, { enabled: fix === "openComputer" }));
  const toAllow = w.failure?.allow ?? [];
  // What its agent may use from now on is said before it is allowed.
  const askAllow = () => {
    const said = widgetAllowWords(t, toAllow, name);
    confirmAction({
      title: said.title,
      text: [said.body, ...said.tools.map((tool) => [tool.covers, tool.caution].filter(Boolean).join(" "))].join(
        "\n\n",
      ),
      action: t("widgets.failure.allow.action"),
      destructive: false,
      onConfirm: () =>
        void allow.mutateAsync({ widgetId: w.id, keys: toAllow.map((a) => a.key) }).then(successHaptic, failed),
    });
  };

  let row: ReactElement | null = null;
  if (held)
    row = (
      <GroupedRow
        icon="pause"
        label={t(
          !held.canContinue
            ? "usageCard.forbidden"
            : held.source === "budget"
              ? "usageCard.hintBudget"
              : "usageCard.hint",
        )}
        labelLines={0}
        action={{ label: t("usageCard.continue"), disabled: !held.canContinue || refreshing, onPress: onRefresh }}
      />
    );
  else if (fix && (fix !== "openComputer" || watches)) {
    const { icon, go } = fix === "openComputer" || fix === "raiseBudget" ? FIX[fix] : FIX_AI;
    row = (
      <GroupedRow
        icon={icon}
        label={t(fix === "openComputer" ? "queue.openComputer" : `usageCard.${fix}`)}
        chevron
        onPress={() => go(w.agentId)}
      />
    );
  } else if (w.status === "failed" && w.failure) {
    if (!needsAi)
      row = w.canEdit ? (
        <GroupedRow
          icon="info"
          label={excerpt(failure(w), REASON)}
          labelLines={0}
          action={{
            label: t(toAllow.length ? "widgets.failure.allow.action" : "widgets.failure.resolve"),
            disabled: refreshing || allow.isPending,
            onPress: toAllow.length ? askAllow : onRefresh,
          }}
        />
      ) : null;
    else if (aiWay && "connect" in aiWay)
      row = <GroupedRow icon="brain" label={t("connectAi.title.any")} chevron onPress={aiWay.connect} />;
    else if (aiWay) row = <GroupedRow icon="brain" label={aiWay.locked} labelLines={0} />;
  }
  return row ? (
    <View style={styles.out}>
      <GroupedList>{row}</GroupedList>
    </View>
  ) : null;
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[4] },
  out: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[3] },
  heading: { paddingHorizontal: SCREEN_X },
  words: { paddingHorizontal: PAGE_X },
});
