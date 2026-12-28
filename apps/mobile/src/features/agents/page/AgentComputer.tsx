import {
  isWaitingHandoff,
  PICTURE_IDLE_MS,
  useAgentHolds,
  useBrowserHandoffActions,
  useLastPicture,
} from "@agenteschat/client";
import { entryKind, entryLine, entryPortrait, entryState, surfaceOf } from "@agenteschat/client/lib/agent-computer";
import { computerName } from "@agenteschat/client/lib/computer";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import type { AgentColorName } from "@agenteschat/ui/agent/engine";
import { useIsFocused } from "expo-router";
import type { TFunction } from "i18next";
import { type ComponentProps, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { ComputerPortrait } from "@/computer/ComputerPortrait";
import { useOrg } from "@/providers/org";
import {
  Button,
  ComputerSky,
  Disclosure,
  GROUPED_ROW,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Pressable,
  PressScale,
  SCREEN_X,
  TakesOver,
  Text,
  textLineOf,
  useChanges,
  useFontScale,
  usePulse,
  useReducedMotion,
  useToast,
} from "@/ui";
import { MOVES_WITH } from "@/ui/entrances";
import { router } from "@/ui/navigation";
import { useContentWidth, useReadableSide } from "@/ui/pane";
import { SOFT_RADIUS } from "@/ui/radius";
import { SPACE } from "@/ui/rhythm";
import { KeptRunningList } from "../../computer/KeptRunning";
import { openComputer } from "../../computer/open";
import { ScreenPicture } from "../../computer/ScreenPicture";
import { useSetupWait } from "../../computer/SetupWait";
import { useAgentComputer } from "../../computer/useAgentComputer";
import { chatHref } from "../../links/logic";
import { REQUEST_RADIUS } from "../../shared/bubble-part";
import { Face } from "../../shared/Face";
import { LoadFailed } from "../../shared/FirstUse";
import { useColors, useDirectory, useNow, useOrgId } from "../../shared/hooks";
import { agentLook, saidOnce } from "../../shared/logic";
import { useWorkingNow } from "../../shared/queries";
import { useAgentPresence } from "../../status/hooks";
import { agoOf } from "../logic";
import { WorkSteps } from "../WorkSteps";
import { type InWindow, Window, workShown } from "../WorkWindow";
import { agoShort, workTitle, workWhere } from "../work";
import type { WorkCardFacts } from "../work-card";
import { AgentNight } from "./AgentNight";
import { computerShown, restWords } from "./computer-card";
import { Part } from "./Part";
import { useAgentWork } from "./useAgentWork";

/** The frame's height for its width: a screen seen from its top, wide and low. */
const SHAPE = 176 / 345;
const INSET = SPACE[2];
/** The squares of its steps, a size over a card's of the strip. */
const STEP = 10;

/**
 * An agent's computer on its page, always there: what the agent has open on it while it works, what it is on and its
 * steps under it; its last screen, or its own night with the agent asleep, while it rests. The frame opens the computer,
 * the words the work. Then whatever else the agent has on now, and what it keeps running.
 *
 * `watched`: the person may ask for its computer. To the others, and where the work isn't on a computer that shows, the
 * card says the work alone, and nothing while there is none. It asks by itself, so nothing else on the page is drawn
 * again for what it says.
 */
export function AgentComputer({ agentId, watched }: { agentId: string; watched: boolean }) {
  const { work, key } = useAgentWork(agentId);
  return (
    <>
      {watched ? <Watched agentId={agentId} work={work} /> : work ? <Working agentId={agentId} work={work} /> : null}
      <OtherJobs agentId={agentId} but={work ? key : null} />
      {watched ? <Kept agentId={agentId} /> : null}
    </>
  );
}

function Watched({ agentId, work }: { agentId: string; work: WorkCardFacts | null }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { org, orgId } = useOrg();
  const dir = useDirectory();
  const focused = useIsFocused();
  const view = useAgentComputer(agentId, focused ? PICTURE_IDLE_MS : false);
  // Asked together with the computer's state, and what stands in the frame waits for both: never one thing, then another.
  const { picture, answered } = useLastPicture(orgId, agentId, {
    enabled: focused && !view.forbidden,
    working: Boolean(work?.on),
  });
  const wait = useSetupWait(view.setup);
  const f = view.facts;
  // A request's minutes left move on too. While the computer is on its way, the time every other line reads.
  const minute = useNow(f?.handoff && isWaitingHandoff(f.handoff) ? 15_000 : 60_000);
  const activeAt = useAgentPresence(agentId)?.status?.activeAt ?? null;
  const size = useFrameSize();
  const look = agentLook(dir.anyAgent(agentId));
  if (view.forbidden || (view.failed && work))
    return work ? <Card {...workCard(t, { work, color: look.color })} /> : null;
  if (view.failed) return <Failed error={view.failed.error} again={() => void view.failed?.refetch()} />;

  const now = wait.now ?? minute;
  const state = f ? entryState(f, now) : null;
  const known = f && state && view.ready && (answered || state.kind === "other") ? { f, state } : null;
  const shown = known
    ? computerShown({
        state: known.state,
        shows: ["screen", "page"].includes(surfaceOf(known.f)),
        standby: known.f.machine?.standby === true,
        picture: picture !== null,
        work,
      })
    : null;
  const heading = t("agentComputer.button");
  const open = () => openComputer(agentId);
  const frame = ((): InWindow => {
    if (!shown || !known) return [<Bones key="bones" />, "bones"];
    if (shown.frame === "work" && work) return workShown({ ...work, color: look.color }, picture);
    if (shown.frame === "picture" && picture) return [<ScreenPicture key="picture" picture={picture} />, "picture"];
    if (shown.frame === "portrait")
      return [
        <Making
          key="portrait"
          color={look.color}
          kind={entryKind(known.f.edition, view.machine)}
          state={entryPortrait(known.state, known.f.setup)}
        />,
        "portrait",
      ];
    return [<AgentNight key="night" agent={look} asleep={shown.asleep} {...size} />, `night ${shown.asleep}`];
  })();

  // Its work, as soon as it is known: what the computer says never changes its words.
  if (work && (!shown || shown.says === "work")) {
    const live = shown?.live ? t("mobile.agent.computerLive") : undefined;
    const computer = shown && !shown.computer ? undefined : { heading, note: live, open };
    return <Card {...workCard(t, { work, color: look.color, frame, computer })} />;
  }
  if (!shown || !known)
    return (
      <Card heading={heading} frame={frame} says="bones">
        <WordsBone />
      </Card>
    );
  const { line, when } = restWords(t, locale, {
    shown,
    rests: known.state.kind === "available",
    line: entryLine(t, known.state, {
      edition: known.f.edition,
      locale,
      computer: computerName(t, org?.name ?? "", view.machine, isPersonal(org)),
      lastSeenAt: view.machine?.lastSeenAt ?? null,
      person: (id) => dir.nameOf({ type: "person", id }) || t("channel.unknownPerson"),
      step: null,
      emailPromised: wait.emailed,
      now: new Date(now),
    }),
    activeAt,
    now: new Date(now),
  });
  return (
    <Card
      heading={heading}
      frame={frame}
      says="rest"
      away={shown.away}
      press={{ go: open, said: saidOnce(heading, line, when) }}
      foot={known.state.kind === "needsYou" ? <Help agentId={agentId} handoffId={known.state.handoff.id} /> : null}
    >
      <Pressable onPress={open} accessible={false} style={({ pressed }) => (pressed ? styles.pressed : null)}>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.words, styles.rest]}
        >
          <Text variant="title" numberOfLines={4} style={styles.shrink}>
            {line}
          </Text>
          {when ? <Text variant="small">{when}</Text> : null}
        </View>
      </Pressable>
    </Card>
  );
}

/** What the agent is on, for who has no computer of its to open: the card says the work, and opens it. */
function Working({ agentId, work }: { agentId: string; work: WorkCardFacts }) {
  const { t } = useTranslation();
  const { color } = agentLook(useDirectory().anyAgent(agentId));
  return <Card {...workCard(t, { work, color })} />;
}

/**
 * The card of what the agent is on: what it has open, then the work in words and its steps, or how it went once it is
 * over. With its computer to open (`computer`) the frame opens that; else both open the work.
 */
function workCard(
  t: TFunction,
  {
    work,
    color,
    frame = workShown({ ...work, color }, null),
    computer,
  }: {
    work: WorkCardFacts;
    color: AgentColorName;
    /** What its frame shows, where that isn't the drawing of what it has open. */
    frame?: InWindow;
    computer?: { heading: string; note: string | undefined; open: () => void } | undefined;
  },
): CardProps {
  const go = () => router.push(work.opens);
  return {
    heading: computer?.heading ?? t("mobile.agent.now"),
    note: computer?.note,
    frame,
    says: "work",
    press: computer ? { go: computer.open, said: saidOnce(computer.heading, computer.note) } : { go, said: null },
    children: <WorkWords work={work} color={color} go={go} />,
  };
}

function WorkWords({ work, color, go }: { work: WorkCardFacts; color: AgentColorName; go: () => void }) {
  const line = textLineOf("small", useFontScale()).height;
  return (
    <Pressable
      onPress={go}
      accessibilityRole="button"
      accessibilityLabel={work.said}
      style={({ pressed }) => [styles.words, pressed && styles.pressed]}
    >
      <View style={styles.what}>
        <Text variant="title" numberOfLines={2} style={styles.grow}>
          {work.what}
        </Text>
        <Disclosure />
      </View>
      <View style={[styles.under, { height: line }]}>
        {work.on ? (
          <WorkSteps color={color} steps={work.steps} size={STEP} />
        ) : (
          <Text variant="small" numberOfLines={1}>
            {work.stands}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

interface CardProps {
  heading: string;
  note?: string | undefined;
  frame: InWindow;
  /** Which words stand under the frame: others take their place. */
  says: "work" | "rest" | "bones";
  away?: boolean;
  /** What the frame opens, and what a screen reader hears of it (null: the words under it open the same). */
  press?: { go: () => void; said: string | null };
  foot?: ReactNode;
  children: ReactNode;
}

/**
 * The card's drawing: a frame with what is on the computer, the words under it, and a button at its foot. It is the
 * same card at rest and at work, so its picture stays where it is when work starts or ends.
 */
function Card({ heading, note, frame: [what, is], says, away = false, press, foot, children }: CardProps) {
  const c = useColors();
  const reduced = useReducedMotion();
  const { height } = useFrameSize();
  const changes = useChanges(says);
  // Its button's corner and the 8 it stands from the card's, as a request's card.
  const corner = foot ? REQUEST_RADIUS : SOFT_RADIUS;
  return (
    <Part>
      <GroupedHeader note={note}>{heading}</GroupedHeader>
      <Animated.View
        layout={reduced ? undefined : MOVES_WITH}
        style={[styles.card, { backgroundColor: c.raised, borderRadius: corner }]}
      >
        <PressScale
          to={0.985}
          haptic={false}
          onPress={press?.go}
          disabled={!press}
          accessible={Boolean(press?.said)}
          accessibilityRole="button"
          accessibilityLabel={press?.said ?? undefined}
          style={{ borderRadius: corner - INSET }}
        >
          <Window height={height} corner={corner - INSET} is={is}>
            <View style={[styles.fill, away && styles.away]}>{what}</View>
          </Window>
        </PressScale>
        {changes === 0 ? children : <TakesOver key={changes}>{children}</TakesOver>}
        {foot}
      </Animated.View>
    </Part>
  );
}

/** The frame inside the card, in the page's column. */
function useFrameSize() {
  const width = useContentWidth() - 2 * (useReadableSide() + SCREEN_X + INSET);
  return { width, height: Math.round(width * SHAPE) };
}

/** The agent asked this person to do something on its screen: take it over, and help. */
function Help({ agentId, handoffId }: { agentId: string; handoffId: string }) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const toast = useToast();
  const { takeControl } = useBrowserHandoffActions(orgId);
  const [helping, setHelping] = useState(false);
  const help = () => {
    setHelping(true);
    void takeControl(handoffId)
      .then(
        () => openComputer(agentId),
        (err: { status?: number }) =>
          toast({ title: t(err.status === 409 ? "browser.card.busy" : "browser.card.openFailed"), icon: "x" }),
      )
      .finally(() => setHelping(false));
  };
  return (
    <View style={styles.help}>
      <Button variant="primary" size="ask" wide label={t("agentComputer.help")} loading={helping} onPress={help} />
    </View>
  );
}

/** The computer itself, while it is being made ready. Still: the sky behind it already moves. */
function Making({
  color,
  ...portrait
}: { color: AgentColorName } & Pick<ComponentProps<typeof ComputerPortrait>, "kind" | "state">) {
  return (
    <View style={[styles.fill, styles.centred]}>
      <ComputerSky color={color} style={StyleSheet.absoluteFill} />
      <ComputerPortrait {...portrait} size={96} live={false} />
    </View>
  );
}

function Bones() {
  const c = useColors();
  return <Animated.View style={[styles.fill, { backgroundColor: c.plate }, usePulse()]} />;
}

/** As tall as the one line it stands for, so nothing under the card moves when that comes. */
function WordsBone() {
  const c = useColors();
  const pulse = usePulse();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.words, styles.centredLine, { height: SPACE[3] + SPACE[4] + textLineOf("title", 1).height }]}
    >
      <Animated.View style={[styles.bone, { backgroundColor: c.plate }, pulse]} />
    </View>
  );
}

function Failed({ error, again }: { error: unknown; again: () => void }) {
  const { t } = useTranslation();
  const c = useColors();
  return (
    <Part>
      <GroupedHeader>{t("agentComputer.button")}</GroupedHeader>
      <View style={[styles.card, { backgroundColor: c.raised, borderRadius: SOFT_RADIUS }]}>
        <LoadFailed size="inline" error={error} onRetry={again} />
      </View>
    </Part>
  );
}

/** What else it has on now, beside what the card says (`but`). */
function OtherJobs({ agentId, but }: { agentId: string; but: string | null }) {
  const { t } = useTranslation();
  const now = useNow();
  const jobs = useWorkingNow().filter((w) => w.agentId === agentId && w.key !== but);
  if (jobs.length === 0) return null;
  return (
    <Part>
      <GroupedHeader>{t("mobile.home.workingNow")}</GroupedHeader>
      {/* Each led by its face in its aura (ADR 0084 §26), not a spinner in its colour. */}
      <GroupedList>
        {jobs.map((w) => (
          <GroupedRow
            key={w.key}
            leading={<Face who={{ type: "agent", id: agentId }} size={GROUPED_ROW.lead} mode="run" live={false} />}
            label={workTitle(t, w)}
            sub={[w.what ? workWhere(t, w) : null, agoShort(t, agoOf(w.since, now))].filter(Boolean).join(" · ")}
            chevron
            onPress={() => router.push(w.missionId ? `/mission/${w.missionId}` : chatHref(w.channelId, w.threadId))}
          />
        ))}
      </GroupedList>
    </Part>
  );
}

/** What it keeps running there, while there is any. */
function Kept({ agentId }: { agentId: string }) {
  const holds = useAgentHolds(useOrgId(), agentId).data?.holds.length ?? 0;
  return holds > 0 ? (
    <Part>
      <KeptRunningList agentId={agentId} />
    </Part>
  ) : null;
}

const styles = StyleSheet.create({
  card: { padding: INSET, borderCurve: "continuous", overflow: "hidden" },
  fill: { flex: 1 },
  away: { opacity: 0.45 },
  centred: { alignItems: "center", justifyContent: "center" },
  // 16 in from the card's edges, whose own room is 8.
  words: { paddingHorizontal: SPACE[2], paddingTop: SPACE[3], paddingBottom: SPACE[2] },
  // The time at the line's end; under it, where the two don't fit one line.
  rest: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    columnGap: SPACE[3],
  },
  what: { flexDirection: "row", alignItems: "center", gap: SPACE[2] },
  under: { marginTop: SPACE[2], justifyContent: "center" },
  grow: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  pressed: { opacity: 0.6 },
  centredLine: { justifyContent: "center" },
  bone: { width: "38%", height: 14, borderRadius: 7 },
  help: { paddingTop: SPACE[1] },
});
