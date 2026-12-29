import { type Memory, useArchiveMemories, useMemory, useOrgMemories } from "@agenteschat/client";
import { canTalk, mayAsk } from "@agenteschat/client/lib/audience";
import { errorText } from "@agenteschat/client/lib/errors";
import { formatInt } from "@agenteschat/client/lib/format";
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
  Icon,
  IconButton,
  Locked,
  PageChip,
  RowPressable,
  SectionHeader,
  SkeletonList,
  Text,
  textLineOf,
  useFontScale,
  useToast,
} from "@/ui";
import { DIMMED } from "@/ui/ListRow";
import { router } from "@/ui/navigation";
import { PAGE_X } from "@/ui/page";
import { RoomyPage } from "@/ui/RoomyPage";
import { SPACE } from "@/ui/rhythm";
import { canEditMemories } from "../agents/logic";
import { useOpenDm } from "../new/useOpenDm";
import { moreAction } from "../settings/parts";
import { useAskGlass } from "../shared/AskGlass";
import { AgentFace } from "../shared/Face";
import { FirstUse, LoadFailed, NoMatch, NoResults } from "../shared/FirstUse";
import { useDirectory, useGrowingList, useMeId, useMyRoleIds, useOrgId, usePullRefresh } from "../shared/hooks";
import { firstOf } from "../shared/logic";
import { PaperScreen } from "../shared/PaperScreen";
import { pickOne } from "../shared/PickerSheet";
import { picksShape } from "../shared/PicksGlass";
import { PickMark, successHaptic, useLatest } from "../shared/parts";
import { useSearchDock } from "../shared/SearchDock";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { RetryLine } from "../shared/TeamSkyEmpty";
import { useSayToAgent } from "../shared/useSayToAgent";
import { HowItLearns } from "./HowItLearns";
import { agentFilters, inAgent, type MemoryGroup, mayChange, memoryGroups, memoryNote, searchMemories } from "./logic";

/** What each group is called: the words an agent's own memory has for them. */
const GROUP = {
  rules: "agentPage.memory.rules",
  ways: "memory.tabs.lessons",
  facts: "memory.tabs.known",
  howTo: "agentPage.memory.howTo",
  archived: "memory.tabs.archived",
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
 * bar's menu leaves one agent's alone (a chip under the title says whose), and holds how the right hand learns. Of one
 * agent it also shows what was archived, and picks several to archive or restore together, in the glass's place.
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
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const dir = useDirectory();
  const sheet = useSheet();
  const memories = useOrgMemories(orgId);
  const all = memories.data;
  const openDm = useOpenDm();
  const hand = rightHandOf(dir.agents);
  // Whoever answers this person: the right hand first (the server's `canTalk` holds the talk permission).
  const listener = [hand, ...dir.agents].find((a) => a && canTalk(a));

  const [agent, setAgent] = useState(first || "all");
  const whose = agent === "all" ? null : agent;
  // One agent's list holds what was archived too, and says which rules I may take back.
  const own = useMemory(orgId, agent, whose !== null);
  const pull = usePullRefresh(() => (whose ? Promise.all([memories.refetch(), own.refetch()]) : memories.refetch()));
  const [archivedOnly, setArchivedOnly] = useState(false);
  // Null while the rows open their pages.
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const search = useSearchDock(t("mobile.memory.search"), () => page.current?.scrollTo({ y: 0 }));
  const q = search.q.trim();
  const nameOf = dir.nameOf;
  // What they know now, until one agent's own list came. Worked out again only when it changes, not at each render.
  const its = useMemo(() => (whose && own.data) || inAgent(all ?? [], agent), [own.data, all, agent, whose]);
  const archivedCount = its.filter((m) => m.archived).length;
  const archived = archivedOnly && archivedCount > 0;
  // The last one restored, by somebody else too: back to what it knows for good, or the next one archived would turn the
  // page over. What was picked to restore isn't picked to archive.
  if (archivedOnly && !archived) {
    setArchivedOnly(false);
    setPicked(null);
  }
  const groups = useMemo(() => {
    const shown = its.filter((m) => m.archived === archived);
    return memoryGroups(q ? searchMemories(shown, q, (id) => nameOf({ type: "agent", id })) : shown);
  }, [its, archived, q, nameOf]);
  const held = groups.reduce((n, g) => n + g.items.length, 0);
  const of = `${agent}|${archived}|${q}`;
  const { rows, more } = useGrowingList(of, FIRST);
  const open = useLatest((m: Memory) => router.push(`/memory/${m.id}?agent=${m.agentId}`));

  const roleIds = useMyRoleIds();
  const meId = useMeId();
  const editable = whose !== null && canEditMemories(dir.agentById.get(whose), { id: meId, org, roleIds });
  const mayPick = (m: Memory) => mayChange(m, editable);
  const pickable = whose && own.data ? groups.flatMap((g) => g.items.filter(mayPick)) : [];
  const chosen = picked ? pickable.filter((m) => picked.has(m.id)).map((m) => m.id) : [];
  const pick = useLatest((m: Memory) =>
    setPicked((was) => {
      const next = new Set(was);
      if (!next.delete(m.id)) next.add(m.id);
      return next;
    }),
  );
  const { change, busy } = useArchiveMany(orgId, agent, (left) => setPicked(left.length > 0 ? new Set(left) : null));
  /** Another list: nothing of the last one stays picked. */
  const show = (whoseNext: string, archivedNext: boolean) => {
    setAgent(whoseNext);
    setArchivedOnly(archivedNext);
    setPicked(null);
  };

  const pickAgent = async () => {
    const key = await pickOne({
      title: t("audit.agent"),
      value: agent,
      options: agentFilters(all ?? [], dir.agents, t("audit.anyAgent")).map(({ key, label }) => ({
        key,
        label,
        leading: key === "all" ? { kind: "icon", name: "agent" } : { kind: "agent", agentId: key },
      })),
    });
    if (key) show(key, false);
  };
  const some = (all ?? []).length > 0 || its.length > 0;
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
      ...(pickable.length > 0
        ? [
            {
              icon: "checkc" as const,
              sf: "checkmark.circle" as const,
              label: t("vault.bulk.select"),
              onPress: () => setPicked(new Set()),
            },
          ]
        : []),
      ...(whose && archivedCount > 0
        ? [
            {
              icon: "archive" as const,
              sf: "archivebox" as const,
              label: t("memory.tabs.archived"),
              sub: formatInt(i18n.language, archivedCount),
              checked: archived,
              onPress: () => show(agent, !archived),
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

  // The list that didn't come: an agent's own first, for what is kept of it may be archived.
  const broken = [own, memories].find((list) => list.isError && !list.data);

  const say = useSayToAgent();
  const ask = useAskGlass({
    agent: hand && mayAsk(org, hand) ? hand : null,
    hint: t("mobile.memory.ask"),
    keep: `ask:memory:${orgId}`,
    send: (words) => say(hand?.id ?? "", t("mobile.memory.tell", { text: words })),
  });
  const finds = some ? search.shape : null;
  const glass = picked
    ? picksShape({
        count: chosen.length,
        said: t("drive.selected", { count: chosen.length }),
        hint: t("vault.bulk.select"),
        act: { label: t(archived ? "memory.restore" : "memory.archive"), onPress: () => change(chosen, !archived) },
        busy,
        onClose: () => setPicked(null),
      })
    : search.on || !ask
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
          <>
            <PageChip
              leading={<AgentFace agentId={whose} size={22} live={false} />}
              label={nameOf({ type: "agent", id: whose })}
              {...(picked ? {} : { onPress: () => void pickAgent() })}
            />
            {archived ? (
              <PageChip
                leading={(color) => <Icon name="archive" size={16} color={color} />}
                label={t("memory.tabs.archived")}
                {...(picked ? {} : { onPress: () => show(agent, false) })}
              />
            ) : null}
          </>
        ) : null
      }
      actions={
        !picked
          ? menu
            ? [menu]
            : []
          : chosen.length < pickable.length
            ? [
                {
                  icon: "checks",
                  sf: "checkmark.circle",
                  text: true,
                  label: t("mobile.picks.all"),
                  disabled: busy,
                  onPress: () => setPicked(new Set(pickable.map((m) => m.id))),
                },
              ]
            : []
      }
      pull={pull}
      scroll={page}
      {...(held > rows ? { grows: { of: `${of}|${rows}`, more } } : {})}
      {...(glass ? { dock: <Dock shape={glass} />, dockHeight: DOCK.height } : {})}
    >
      {/* Its own list didn't come: what is here is what it knows now, with nothing archived and nothing to pick. */}
      {own.isError && !own.data && its.length > 0 ? <RetryLine onRetry={() => void own.refetch()} /> : null}
      {(memories.isLoading || own.isLoading) && its.length === 0 ? (
        <SkeletonList rows={6} />
      ) : broken && its.length === 0 ? (
        <LoadFailed error={broken.error} onRetry={() => void broken.refetch()} size="page" />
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
            onPress={() => show("all", false)}
          />
        )
      ) : (
        <Locked when={busy}>
          {firstOf(groups, rows).map((g) => (
            <View key={g.key}>
              {/* The archived ones are alone, and the chip over them says what they are. */}
              {g.key === "archived" ? null : <SectionHeader title={t(GROUP[g.key])} />}
              {g.items.map((m) => (
                <MemoryRow
                  key={m.id}
                  memory={m}
                  hand={hand?.id}
                  onPress={picked ? pick : open}
                  pick={!picked ? null : !mayPick(m) ? "never" : picked.has(m.id) ? "on" : "off"}
                />
              ))}
            </View>
          ))}
        </Locked>
      )}
    </PaperScreen>
  );
}

/**
 * Archives or restores several of an agent's memories together, then says how many changed, with Undo, and how many
 * didn't and why. `onLeft`: the ones that didn't, which stay picked.
 */
function useArchiveMany(orgId: string, agentId: string, onLeft: (ids: readonly string[]) => void) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const many = useArchiveMemories(orgId);
  const change = (ids: readonly string[], archived: boolean, undoes = false) =>
    void many.mutateAsync({ agentId, ids, archived }).then(({ done, failed, error }) => {
      if (!undoes) onLeft(failed);
      const left = t("memory.manyFailed", { count: failed.length });
      const why = failed.length > 0 ? errorText(t, error, i18n.language) : "";
      if (done.length === 0) return toast({ title: left, subtitle: why, icon: "x" });
      successHaptic();
      toast({
        title: t(archived ? "memory.archivedMany" : "memory.restoredMany", { count: done.length }),
        // One notice says both: a second one would take Undo's place.
        ...(why ? { subtitle: t("common.joinSentences", { a: left, b: why }) } : {}),
        icon: archived ? "archive" : "check",
        ...(undoes ? {} : { action: { label: t("agentGroups.undo"), onPress: () => change(done, !archived, true) } }),
      });
    });
  return { change, busy: many.isPending };
}

/** What an agent keeps, in a sentence beside its face; under it only what changes how it is read (`memoryNote`). */
const MemoryRow = memo(function MemoryRow({
  memory: m,
  hand,
  onPress,
  pick,
}: {
  memory: Memory;
  /** The right hand's id. */
  hand: string | undefined;
  onPress: (m: Memory) => void;
  /** While memories are being picked: whether it is, or that it never can be; null: nothing is being picked. */
  pick: "on" | "off" | "never" | null;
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
      onPress={() => onPress(m)}
      accessibilityRole="button"
      accessibilityLabel={[says, note, dir.nameOf({ type: "agent", id: m.agentId })].filter(Boolean).join(", ")}
      {...(pick
        ? {
            disabled: pick === "never",
            accessibilityRole: "checkbox" as const,
            accessibilityState: { checked: pick === "on", disabled: pick === "never" },
          }
        : {})}
      style={[styles.row, pick === "never" && styles.never]}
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
      {pick && pick !== "never" ? <PickMark on={pick === "on"} /> : null}
    </RowPressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: SPACE[3], paddingHorizontal: PAGE_X, paddingVertical: SPACE[3] },
  never: { opacity: DIMMED },
  face: { justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
});
