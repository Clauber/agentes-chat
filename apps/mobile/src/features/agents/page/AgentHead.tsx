import { type Agent, useAgentDetail } from "@agenteschat/client";
import { canTalk, planKeepsOut, writesDm } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { isOutOfOffice } from "@agenteschat/client/lib/presence";
import { memo, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { hydrateSavedChat } from "@/lib/snapshot";
import {
  AgentAvatar,
  type AgentLookInput,
  type AgentMode,
  type ArtPlace,
  Button,
  haptics,
  Icon,
  type IconName,
  PAGE_X,
  PressScale,
  SCREEN_X,
  Text,
  useTheme,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { TextCap } from "@/ui/text-scale";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { useCallsAvailable } from "../../calls/queries";
import { PAGE_FACE } from "../../chat/logic";
import { AgentPlanOwnerOnly } from "../../chat/PlanOwnerOnly";
import { AgentNoDm, LetMeTalkButton } from "../../chat/ReachLines";
import { startChatPush } from "../../chats/push";
import { chatHref } from "../../links/logic";
import { useWarm } from "../../links/warm";
import { useOpenDm } from "../../new/useOpenDm";
import { WRITE_KINDS, type WriteKind } from "../../new/write";
import { AgentFace } from "../../shared/Face";
import { useColors, useOrgId } from "../../shared/hooks";
import { agentLook } from "../../shared/logic";
import { useWorkingNow } from "../../shared/queries";
import { FEET, useStands } from "../../shared/SkyPage";
import { useAgentPresence, useAgentProfileStatus } from "../../status/hooks";
import { useAgentRights } from "../rights";
import { useAgentDm, useCallAgent } from "../useCallAgent";
import { type AgentDoor, BODY, bodyBox, bodyMode, doorsOf, ROOM, ROOM_TOP, SHRINKS, SMILES, STARTLED } from "./head";

/** Its name, from the team or, for one no longer on it, from its page's own read. */
export function useAgentName(id: string): string {
  const { agent } = useAgentRights(id);
  const detail = useAgentDetail(useOrgId(), id);
  return agent?.name ?? detail.data?.name ?? "";
}

/**
 * The head of an agent's page: the agent itself, large and alive in a sky of its own color, its name and what it does in
 * a word, then what one can start with it. It shrinks onto its name as the page goes up, and the bar takes both
 * (`AgentHeadSmall`). Where it isn't this person's to talk to, the page says why in the doors' place, with the way out.
 */
export const AgentHead = memo(function AgentHead({
  id,
  at,
  arrived,
  trying,
  onWrite,
}: {
  id: string;
  at: ArtPlace;
  /** The page's slide has ended: it says hello. */
  arrived: boolean;
  /** Its looks are being tried on it. */
  trying: boolean;
  /** A task or a routine of its own begins, at the page's foot. */
  onWrite: (kind: WriteKind) => void;
}) {
  const { t } = useTranslation();
  const { agent, org, facts, rightHand } = useAgentRights(id);
  const detail = useAgentDetail(useOrgId(), id);
  const name = useAgentName(id);
  const busy = useWorkingNow().some((w) => w.agentId === id);
  const out = isOutOfOffice(useAgentPresence(id)?.status?.status);
  const said = useAgentProfileStatus(id, name)?.line;
  const doors = doorsOf(org, agent, useCallsAvailable());
  const role = (agent?.role || detail.data?.role || "").trim();
  const line = rightHand
    ? t("rightHand.labelCapitalized")
    : [role || (agent?.handle ? `@${agent.handle}` : null), facts ? t("agentPage.facts.private") : null]
        .filter(Boolean)
        .join(" · ");
  return (
    <View style={styles.head}>
      <View style={styles.room}>
        <Standing
          look={agentLook(agent)}
          mode={bodyMode({ trying, busy, out })}
          said={said}
          at={at}
          arrived={arrived}
        />
      </View>
      <View style={styles.words}>
        <Text variant="display2" accessibilityRole="header" style={styles.center}>
          {name}
        </Text>
        {line ? (
          <Text variant="small" tone="muted" numberOfLines={2} style={styles.center}>
            {line}
          </Text>
        ) : null}
      </View>
      {agent ? <Closed agent={agent} id={id} /> : null}
      {agent && doors.length > 0 ? (
        <Doors agent={agent} doors={doors} alone={!writesDm(org, agent)} onWrite={onWrite} />
      ) : null}
    </View>
  );
});

/** The same agent once the page took it: its face and its name, on the bar's middle. */
export const AgentHeadSmall = memo(function AgentHeadSmall({ id }: { id: string }) {
  const name = useAgentName(id);
  return (
    <>
      <AgentFace agentId={id} size={PAGE_FACE} live={false} />
      <TextCap max={CHROME_MAX_SCALE}>
        <Text variant="title" numberOfLines={1} style={styles.smallName}>
          {name}
        </Text>
      </TextCap>
    </>
  );
});

/**
 * The agent on its feet, smiling once as the page opens unless it is at work or away. It answers a touch: startled, a
 * small hop, then a smile. A screen reader hears how it is, with why.
 */
function Standing({
  look,
  mode,
  said,
  at,
  arrived,
}: {
  look: AgentLookInput;
  mode: AgentMode;
  said: string | undefined;
  at: ArtPlace;
  arrived: boolean;
}) {
  const { motion: m, reducedMotion } = useTheme();
  const hello = useHello(arrived);
  const [mood, setMood] = useState<"surprised" | "happy" | null>(null);
  const hop = useSharedValue(1);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const forget = () => {
    for (const timer of timers.current) clearTimeout(timer);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: it reads what is under way as the page goes
  useEffect(() => forget, []);
  const stands = useStands(at, SHRINKS);
  const hops = useAnimatedStyle(() => ({ transform: [{ scale: hop.get() }] }));
  const touch = () => {
    haptics.light();
    forget();
    setMood("surprised");
    if (!reducedMotion)
      hop.set(withSequence(withTiming(0.9, { duration: m.fast, easing: m.easeOut }), withSpring(1, m.bounce)));
    timers.current = [setTimeout(() => setMood("happy"), STARTLED), setTimeout(() => setMood(null), STARTLED + SMILES)];
  };
  const expression = mood ?? (hello && mode === "idle" ? "happy" : undefined);
  return (
    <Animated.View style={[FEET, stands]} {...(said ? { accessible: true, accessibilityLabel: said } : {})}>
      <Pressable accessible={false} onPress={touch}>
        <Animated.View style={[FEET, hops]}>
          <AgentAvatar
            agent={look}
            size={bodyBox(BODY, Boolean(look.accessory && look.accessory !== "none"))}
            mode={mode}
            framed={false}
            {...(expression ? { expression } : {})}
          />
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

/** True until a moment after the page has come in: the face's hello, a rare and small one. */
function useHello(arrived: boolean) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!arrived) return;
    const off = setTimeout(() => setOn(false), SMILES);
    return () => clearTimeout(off);
  }, [arrived]);
  return on;
}

const DOORS = {
  chat: { icon: "chat", name: "mobile.agent.talk" },
  call: { icon: "call", name: "mobile.phoneCall.call" },
  task: WRITE_KINDS.task,
  routine: WRITE_KINDS.routine,
} as const satisfies Record<AgentDoor, { icon: IconName; name: string }>;

/**
 * What one can start with it, side by side and equal; a single one is a button as wide as the page. `alone`: the page
 * already has its main button (`Closed`).
 */
function Doors({
  agent,
  doors,
  alone,
  onWrite,
}: {
  agent: Agent;
  doors: AgentDoor[];
  alone: boolean;
  onWrite: (kind: WriteKind) => void;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { id } = agent;
  const dm = useAgentDm(id);
  const warm = useWarm();
  const openDm = useOpenDm();
  const { call, pending } = useCallAgent();
  const [opening, setOpening] = useState(false);
  const talk = () => {
    // One known here opens on the tap, on what the phone kept of it; else the server opens it.
    if (dm) {
      startChatPush(dm);
      hydrateSavedChat(orgId, dm);
      return router.push(chatHref(dm));
    }
    if (opening) return;
    setOpening(true);
    void openDm({ agentId: id }, { push: true }).finally(() => setOpening(false));
  };
  const opens: Record<AgentDoor, () => void> = {
    chat: talk,
    call: () => call(id),
    task: () => onWrite("task"),
    routine: () => onWrite("routine"),
  };
  const busy = (door: AgentDoor) => (door === "chat" ? opening : door === "call" && pending);
  const [first] = doors;
  if (doors.length === 1 && first)
    return (
      <View style={styles.doors}>
        <View style={styles.whole}>
          <Button
            variant={alone ? "secondary" : "primary"}
            wide
            label={t(DOORS[first].name)}
            loading={busy(first)}
            onPress={opens[first]}
          />
        </View>
      </View>
    );
  return (
    <View style={styles.doors}>
      {doors.map((door) => (
        <Door
          key={door}
          icon={DOORS[door].icon}
          label={t(DOORS[door].name)}
          busy={busy(door)}
          onPress={opens[door]}
          {...(door === "chat" && dm ? { onLand: () => warm(chatHref(dm)) } : {})}
        />
      ))}
    </View>
  );
}

function Door({
  icon,
  label,
  busy,
  onPress,
  onLand,
}: {
  icon: IconName;
  label: string;
  busy: boolean;
  onPress: () => void;
  onLand?: () => void;
}) {
  const c = useColors();
  return (
    <PressScale
      to={0.95}
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      {...(onLand ? { onTouchStart: onLand } : {})}
      style={[styles.door, { backgroundColor: c.raised, opacity: busy ? 0.5 : 1 }]}
      contentStyle={styles.doorIn}
    >
      <Icon name={icon} size={23} color={c.ink} />
      <TextCap max={CHROME_MAX_SCALE}>
        <Text
          variant="label"
          tone="ink"
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={styles.center}
        >
          {label}
        </Text>
      </TextCap>
    </PressScale>
  );
}

/**
 * Why it isn't this person's to talk to, or not here, with the way out: its owner to ask, themselves to let in, a
 * channel to call it in, its plan's owner. Nothing for one that answers them.
 */
function Closed({ agent, id }: { agent: Agent; id: string }) {
  const { t } = useTranslation();
  const { dir, org, details, facts } = useAgentRights(id);
  const openDm = useOpenDm();
  const [asking, setAsking] = useState(false);
  // A role that answers for it (ADR 0085, addendum of 2026-11-21) has nobody to write to.
  const owner = details ? null : agent.ownerUserId;
  const ownerName = owner ? dir.memberById.get(owner)?.name : undefined;
  const refuses = !canTalk(agent);
  const noDm = !refuses && !writesDm(org, agent);
  const plan = !noDm && Boolean(planKeepsOut(agent));
  if (!owner && !refuses && !noDm && !plan) return null;
  const ask = (userId: string) => {
    if (asking) return;
    setAsking(true);
    void openDm({ userId }, { push: true }).finally(() => setAsking(false));
  };
  let why: ReactNode = null;
  if (refuses && !facts)
    why = (
      <Text variant="small" tone="muted" style={styles.center}>
        {details ? t("mobile.agent.cantTalk") : t("profile.detailsHidden", agentGrammar(agent.name))}
      </Text>
    );
  return (
    <View style={styles.closed}>
      {why}
      {owner ? (
        <Button
          variant="primary"
          wide
          wrap
          label={facts && ownerName ? t("agentPage.facts.ask", { owner: ownerName }) : t("profile.askAccess")}
          loading={asking}
          onPress={() => ask(owner)}
        />
      ) : null}
      <LetMeTalkButton agent={agent} />
      {noDm ? <AgentNoDm agent={agent} /> : null}
      {plan ? <AgentPlanOwnerOnly agent={agent} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { paddingTop: ROOM_TOP },
  room: { height: ROOM, alignItems: "center", justifyContent: "flex-end" },
  words: { marginTop: SPACE[2], paddingHorizontal: PAGE_X, gap: SPACE[1] },
  center: { textAlign: "center" },
  smallName: { marginLeft: SPACE[2], flexShrink: 1 },
  doors: { flexDirection: "row", gap: SPACE[2], marginTop: PAGE_X, paddingHorizontal: SCREEN_X },
  whole: { flex: 1 },
  door: { flex: 1, minHeight: 64, borderRadius: 20, borderCurve: "continuous" },
  doorIn: { alignItems: "center", justifyContent: "center", gap: SPACE[1], paddingHorizontal: SPACE[1] },
  closed: { marginTop: PAGE_X, paddingHorizontal: SCREEN_X, gap: SPACE[3] },
});
