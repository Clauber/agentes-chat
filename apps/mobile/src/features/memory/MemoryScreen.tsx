import { type Memory, useOrgMemories } from "@agenteschat/client";
import { canTalk, mayAsk } from "@agenteschat/client/lib/audience";
import { memoryLine } from "@agenteschat/client/lib/proposals";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { memo, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { useOrg } from "@/providers/org";
import {
  DOCK,
  Dock,
  IconButton,
  PageChip,
  RowPressable,
  SectionHeader,
  SkeletonList,
  Text,
  textLineOf,
  useFontScale,
} from "@/ui";
import { router } from "@/ui/navigation";
import { PAGE_X } from "@/ui/page";
import { RoomyPage } from "@/ui/RoomyPage";
import { SPACE } from "@/ui/rhythm";
import { useOpenDm } from "../new/useOpenDm";
import { moreAction } from "../settings/parts";
import { useAskGlass } from "../shared/AskGlass";
import { AgentFace } from "../shared/Face";
import { FirstUse, LoadFailed, NoMatch, NoResults } from "../shared/FirstUse";
import { useDirectory, useGrowingList, useOrgId, usePullRefresh } from "../shared/hooks";
import { firstOf } from "../shared/logic";
import { PaperScreen } from "../shared/PaperScreen";
import { pickOne } from "../shared/PickerSheet";
import { useLatest } from "../shared/parts";
import { useSearchDock } from "../shared/SearchDock";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { useSayToAgent } from "../shared/useSayToAgent";
import { HowItLearns } from "./HowItLearns";
import { agentFilters, inAgent, type MemoryGroup, memoryGroups, memoryNote, searchMemories } from "./logic";

/** What each group is called: the words an agent's own memory has for them. */
const GROUP = {
  rules: "agentPage.memory.rules",
  ways: "memory.tabs.lessons",
  facts: "memory.tabs.known",
  howTo: "agentPage.memory.howTo",
} as const satisfies Record<MemoryGroup["key"], string>;

/** The rows drawn as the page opens, and as many more each time its end comes near. */
const FIRST = 16;
const FACE = 28;

/**
 * Memory, from the menu (ADR 0339): what the agents learned with the team, a sentence each beside the face of whoever
 * keeps it, by what it is: the rules people gave, how each one likes things done, the facts and the decisions, how
 * something is done. The newest come first in each. A press opens the memory, to set right or to forget.
 *
 * Its glass tells the right hand something to keep, and holds the search, which looks in the agents' names too. The
 * bar's menu leaves one agent's alone (a chip under the title says whose), and holds how the right hand learns.
 */
export function MemoryScreen({ agent }: { agent?: string | undefined }) {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <Memories first={agent} />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function Memories({ first }: { first?: string | undefined }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const dir = useDirectory();
  const sheet = useSheet();
  const memories = useOrgMemories(orgId);
  const all = memories.data;
  const pull = usePullRefresh(memories.refetch);
  const openDm = useOpenDm();
  const hand = rightHandOf(dir.agents);
  // Whoever answers this person: the right hand first (the server's `canTalk` holds the talk permission).
  const listener = [hand, ...dir.agents].find((a) => a && canTalk(a));

  const [agent, setAgent] = useState(first || "all");
  const whose = agent === "all" ? null : agent;
  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const search = useSearchDock(t("mobile.memory.search"), () => page.current?.scrollTo({ y: 0 }));
  const q = search.q.trim();
  const nameOf = dir.nameOf;
  // Worked out again only when the memories or the words change, not at each render.
  const groups = useMemo(() => {
    const its = inAgent(all ?? [], agent);
    return memoryGroups(q ? searchMemories(its, q, (id) => nameOf({ type: "agent", id })) : its);
  }, [all, agent, q, nameOf]);
  const held = groups.reduce((n, g) => n + g.items.length, 0);
  const of = `${agent}|${q}`;
  const { rows, more } = useGrowingList(of, FIRST);
  const open = useLatest((m: Memory) => router.push(`/memory/${m.id}`));

  const pickAgent = async () => {
    const picked = await pickOne({
      title: t("audit.agent"),
      value: agent,
      options: agentFilters(all ?? [], dir.agents, t("audit.anyAgent")).map(({ key, label }) => ({
        key,
        label,
        leading: key === "all" ? { kind: "icon", name: "agent" } : { kind: "agent", agentId: key },
      })),
    });
    if (picked) setAgent(picked);
  };
  const some = (all ?? []).length > 0;
  const menu = moreAction(
    t("mobile.memory.title"),
    [
      ...(some
        ? [
            {
              icon: "filter" as const,
              sf: "line.3.horizontal.decrease" as const,
              label: t("audit.agent"),
              sub: whose ? nameOf({ type: "agent", id: whose }) : t("audit.anyAgent"),
              onPress: () => void pickAgent(),
            },
          ]
        : []),
      ...(hand
        ? [
            {
              icon: "gear" as const,
              sf: "gearshape" as const,
              label: t("agentPage.memory.learning.title"),
              onPress: () => sheet.open(<HowItLearns agentId={hand.id} />),
            },
          ]
        : []),
    ],
    { label: t("common.more"), cancel: t("common.cancel") },
  );

  const say = useSayToAgent();
  const ask = useAskGlass({
    agent: hand && mayAsk(org, hand) ? hand : null,
    hint: t("mobile.memory.ask"),
    keep: "ask:memory",
    send: (words) => say(hand?.id ?? "", t("mobile.memory.tell", { text: words })),
  });
  const finds = some ? search.shape : null;
  const glass =
    search.on || !ask
      ? finds
      : (ask.shape ??
        ask.rest(
          finds ? <IconButton soft icon="search" label={t("mobile.memory.search")} onPress={search.open} /> : null,
        ));
  return (
    <PaperScreen
      title={t("mobile.memory.title")}
      subtitle={t("mobile.memory.line")}
      chips={
        whose ? (
          <PageChip
            leading={<AgentFace agentId={whose} size={22} live={false} />}
            label={nameOf({ type: "agent", id: whose })}
            onPress={() => void pickAgent()}
          />
        ) : null
      }
      {...(menu ? { actions: [menu] } : {})}
      pull={pull}
      scroll={page}
      {...(held > rows ? { grows: { of: `${of}|${rows}`, more } } : {})}
      {...(glass ? { dock: <Dock shape={glass} />, dockHeight: DOCK.height } : {})}
    >
      {memories.isLoading ? (
        <SkeletonList rows={6} />
      ) : memories.isError && !all ? (
        <LoadFailed error={memories.error} onRetry={() => void memories.refetch()} size="page" />
      ) : !some ? (
        <FirstUse
          place="memory"
          mood="thinking"
          acts={Boolean(listener)}
          label={listener ? t("team.sectors.ask", { name: listener.name }) : undefined}
          icon="chat"
          onPress={
            listener
              ? () => void openDm({ agentId: listener.id }, { compose: true, text: t("mobile.empty.memory.ask") })
              : undefined
          }
        />
      ) : held === 0 ? (
        q ? (
          <NoMatch q={search.q} onClear={search.clear} />
        ) : (
          <NoResults
            icon="brain"
            title={t("mobile.empty.memory.noneForAgent")}
            label={t("audit.anyAgent")}
            onPress={() => setAgent("all")}
          />
        )
      ) : (
        firstOf(groups, rows).map((g) => (
          <View key={g.key}>
            <SectionHeader title={t(GROUP[g.key])} />
            {g.items.map((m) => (
              <MemoryRow key={m.id} memory={m} hand={hand?.id} onOpen={open} />
            ))}
          </View>
        ))
      )}
    </PaperScreen>
  );
}

/** What an agent keeps, in a sentence beside its face; under it only what changes how it is read (`memoryNote`). */
const MemoryRow = memo(function MemoryRow({
  memory: m,
  hand,
  onOpen,
}: {
  memory: Memory;
  /** The right hand's id. */
  hand: string | undefined;
  onOpen: (m: Memory) => void;
}) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const line = textLineOf("body", useFontScale()).height;
  const says = m.summary ?? memoryLine(t, m);
  const is = memoryNote(m, hand);
  const note =
    is === "disputed"
      ? t("agentPage.memory.disputed")
      : is === "onlyYou"
        ? t("agentPage.memory.learning.onlyYou")
        : is
          ? t("agentPage.memory.learning.everyoneIn", { channel: is.channel })
          : undefined;
  return (
    <RowPressable
      onPress={() => onOpen(m)}
      accessibilityRole="button"
      accessibilityLabel={[says, note, dir.nameOf({ type: "agent", id: m.agentId })].filter(Boolean).join(", ")}
      style={styles.row}
    >
      <View style={[styles.face, { height: line }]}>
        <AgentFace agentId={m.agentId} size={FACE} live={false} />
      </View>
      <View style={styles.words}>
        <Text variant="body" numberOfLines={4}>
          {says}
        </Text>
        {note ? (
          <Text variant="small" tone="muted">
            {note}
          </Text>
        ) : null}
      </View>
    </RowPressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: SPACE[3], paddingHorizontal: PAGE_X, paddingVertical: SPACE[3] },
  face: { justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
});
