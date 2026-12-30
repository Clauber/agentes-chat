import type { Agent, AgentGroup } from "@agenteschat/client";
import { formatInt } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import { Stack } from "expo-router";
import { useFocusEffect } from "expo-router/react-navigation";
import { type ReactNode, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import type { Gaze } from "@/agent/AgentAvatar";
import { hydrateSavedChat } from "@/lib/snapshot";
import { readValueSync, STORED, writeValue } from "@/lib/storage";
import { useOrg } from "@/providers/org";
import {
  type HeaderAction,
  Locked,
  SkeletonList,
  SkeletonOver,
  StepsAside,
  TakesOver,
  useFirstLoad,
  useReducedMotion,
  useWide,
} from "@/ui";
import { MOVES_WITH } from "@/ui/entrances";
import { router } from "@/ui/navigation";
import { openConnectAi } from "../ai/NoAiCard";
import { CollapsibleSection, LandRow, useCollapsedSections } from "../chats/HomeSection";
import { LIST_FIRST } from "../chats/logic";
import { usePins } from "../chats/pins";
import { startChatPush } from "../chats/push";
import { chatHref } from "../links/logic";
import { useWarm } from "../links/warm";
import { mayCreate } from "../new/logic";
import { useOpenDm } from "../new/useOpenDm";
import { chooseAction } from "../settings/parts";
import { BackClears } from "../shared/BackClears";
import { FirstUse, LoadFailed, NoneHere } from "../shared/FirstUse";
import { useDirectory, useGrowingList, useOrgId, usePullRefresh, useSavedTab } from "../shared/hooks";
import { PlaceScreen } from "../shared/PlaceScreen";
import { useLatest } from "../shared/parts";
import { SheetHostProvider } from "../shared/SheetHost";
import { RetryLine } from "../shared/TeamSkyEmpty";
import { tabCreateAction } from "../tabs/logic";
import { useBarCreate } from "../tabs/use-bar";
import { useSectorMenu } from "../team/SectorScreen";
import { AgentRow, type RowDoors } from "./AgentRow";
import { useAgentsChanges, usePickable } from "./AgentsBulk";
import { AgentsFilters } from "./AgentsFilters";
import { AgentsHandoff, AgentsSplit } from "./AgentsSplit";
import { ArchivedAgents, useArchivedAgents, useBringBack } from "./ArchivedAgents";
import { AtWorkStrip } from "./AtWorkStrip";
import { ARRIVAL_LOOK_MS, clearArrived, useArrived } from "./arrival";
import { agentHref, agentSplit, useAgentOpener } from "./split";
import {
  firstRows,
  isAtWork,
  keptOrder,
  orderOf,
  TEAM_ORDERS,
  type TeamFilter,
  type TeamOrder,
  type TeamSection,
  teamSections,
} from "./team-list";
import { useAgentMenu } from "./useAgentMenu";
import { useTeam } from "./useTeam";

/** Rows whose agent moves (a long team stays light). */
const LIVE_ROWS = 8;
/** A list up to this long glides its rows to their new places, as Conversas'; a longer one jumps. */
const MOVING_ROWS = 30;
/** Said either way: a screen's options merge, so the bar the split hid stays hidden until it is shown again. */
const SPLIT_OPTIONS = { headerShown: false };
const LIST_OPTIONS = { headerShown: true };

/**
 * Agentes (ADR 0339): the team, whoever is doing something first. Who is at work is at its top, a card each with what
 * it is on (`AtWorkStrip`); under them the words that choose who shows (`AgentsFilters`), then everybody, in Conversas'
 * own rows: who waits on you, the right hand, and the rest by department, by your latest conversation or by name. A row
 * says one thing of its agent and a press opens it: our conversation, or where it waits on you; its face opens its page,
 * and a hold its menu. Several are picked from the words' menu, to change their AI, department or owner together, or
 * the archived ones to bring them back. The bar's "+" makes one. The list opens with a screen of rows and grows as its
 * end comes near. On a large screen (ADR 0212: the iPhone Duo's inner display) an agent's page opens beside the list
 * instead (`AgentsSplit`), each pane with its own bar: the tab's bar would stand over both. A compact window shows the
 * list alone.
 */
export function AgentsScreen() {
  const wide = useWide();
  const list = (
    <SheetHostProvider>
      <AgentsList />
    </SheetHostProvider>
  );
  return (
    <>
      <Stack.Screen options={wide ? SPLIT_OPTIONS : LIST_OPTIONS} />
      <AgentsHandoff wide={wide} />
      {wide ? <AgentsSplit list={list} /> : list}
    </>
  );
}

/** Agentes' list (see `AgentsScreen`). */
function AgentsList() {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  // Who waits for me is said with what waits in the inbox.
  useSavedTab(orgId, "inbox");
  const team = useTeam();
  const { agents, states, waiting, groups, talked, dmOf } = team;
  const { archived, refetch: archivedAgain } = useArchivedAgents();
  const archivedTitle = `${t("mobile.agents.filter.archived")} · ${formatInt(i18n.language, archived.length)}`;
  const pins = usePins();
  const { filter, listed, choose } = useShown(orgId, archived.length > 0);
  const showAll = useCallback(() => choose("all"), [choose]);

  // The order they come in, and the first rows of them.
  const orders = groups.length > 0 ? TEAM_ORDERS : TEAM_ORDERS.filter((o) => o !== "sector");
  const kept = useKeptOrder();
  const order = orderOf(kept.order, groups.length > 0);
  const folds = useCollapsedSections<string>(STORED.agentGroupsCollapsed, null);
  const closed = (groupId: string) => folds.collapsed.includes(groupId);
  // Favorites the person chose lead, with their pin, as in Conversas. Day one's (ADR 0260) are in their place.
  const favorites = pins.chosen ? pins.pins.agents : NOBODY;
  const listOf = (shows: "all" | "working" | "free") =>
    teamSections({ agents, states, waiting, filter: shows, order, groups, pinned: favorites, talked });
  const everybody = useGrowingList(orgId, LIST_FIRST);
  const some = useGrowingList(`${orgId} ${listed}`, LIST_FIRST);
  const whole = firstRows(listOf("all"), everybody.rows, closed);
  const part = listed === "working" || listed === "free" ? firstRows(listOf(listed), some.rows, closed) : null;
  const more = () => {
    if (listed === "all") {
      if (!whole.whole) everybody.more();
    } else if (part ? !part.whole : some.rows < archived.length) some.more();
  };

  // Several picked to change together: the ones I manage or answer for.
  const pickable = usePickable();
  const mayPick = useMemo(() => new Set(agents.filter(pickable).map((a) => a.id)), [agents, pickable]);
  const { picks: allPicks, away, begin, end, leave, pick } = usePicks(orgId);
  // Or archived ones, to come back together: the two never mix, and the words that leave the one end it.
  const back = away ? allPicks : null;
  const picks = away ? null : allPicks;
  const bringBack = useBringBack();
  const { changesOf, busy } = useAgentsChanges(groups);
  useBackEnds(allPicks !== null, end);

  // Beside the list (ADR 0212) the first agent's page shows while none is chosen; before the frame is shown, so the
  // pane doesn't say "nothing open" first.
  const opener = useAgentOpener();
  const drawn = whole.sections.flatMap((s) => (s.group && closed(s.group.id) ? [] : s.agents.map((a) => a.id)));
  const firstId = drawn[0] ?? null;
  useLayoutEffect(() => {
    if (opener) agentSplit.offer(opener.orgId, firstId);
  }, [opener, firstId]);

  // What a press opens. One object for every row and card, so a memoized one isn't drawn again for it.
  const dir = useDirectory();
  const openDm = useOpenDm();
  const warmed = useWarm();
  const page = useLatest((id: string) => (opener ? opener.open(id) : router.push(agentHref(id))));
  const menu = useAgentMenu({ pins, changesOf, page });
  const open = useLatest((agent: Agent) => {
    if (opener) return opener.open(agent.id);
    const to = team.leadsTo(agent);
    if (to.kind === "at") return router.push(to.href);
    if (to.kind === "connect") return openConnectAi({ agentId: agent.id });
    if (to.kind === "page") return page(agent.id);
    const dm = dmOf.get(agent.id);
    if (!dm) return void openDm({ agentId: agent.id }, { push: true });
    hydrateSavedChat(orgId, dm);
    startChatPush(dm);
    router.push(chatHref(dm));
  });
  const warm = useLatest((agent: Agent) => {
    const to = team.leadsTo(agent);
    if (opener || to.kind === "page") return warmed(agentHref(agent.id));
    if (to.kind === "at") return warmed(to.href);
    const dm = to.kind === "talk" ? dmOf.get(agent.id) : undefined;
    if (!dm) return;
    hydrateSavedChat(orgId, dm);
    warmed(chatHref(dm));
  });
  const hold = useLatest((id: string) => {
    const agent = dir.agentById.get(id);
    if (agent) menu(agent);
  });
  const doors = useMemo<RowDoors>(() => ({ page, open, warm, hold, pick }), [page, open, warm, hold, pick]);

  const greeting = useGreeting(drawn);
  const newcomer = greeting ? drawn.indexOf(greeting.id) : -1;
  const rowOf = (agent: Agent, i: number) => {
    const at = newcomer < 0 ? -1 : drawn.indexOf(agent.id);
    const gaze: Gaze | undefined = at < 0 || at === newcomer ? undefined : at < newcomer ? "down" : "up";
    return (
      <AgentRow
        agent={agent}
        facts={team.factsOf(agent)}
        // The newcomer and the ones looking at it move while it comes in, wherever they are in the list.
        live={i < LIVE_ROWS || greeting !== null}
        pinned={pins.isPinned("agents", agent.id)}
        arriving={greeting?.id !== agent.id ? null : greeting.here ? "here" : "due"}
        gaze={gaze}
        pick={!picks ? null : !mayPick.has(agent.id) ? "never" : picks.has(agent.id) ? "on" : "off"}
        doors={doors}
      />
    );
  };

  const pull = usePullRefresh(async () => {
    const [came] = await Promise.all([team.refetch(), listed === "archived" ? archivedAgain() : null]);
    return came;
  });
  const load = useFirstLoad(team.loading);
  const reduced = useReducedMotion();
  // A server without the task manager shows no way into it.
  const [noManager, setNoManager] = useState(false);
  const [folded, setFolded] = useState(true);
  const sectorMenu = useSectorMenu();
  const creates = mayCreate(org, "agent");
  const create = { label: t("mobile.agents.create"), onPress: () => router.push("/new-agent") };
  // The "+" makes an agent here, never the generic New. On a phone it is the bar's at the foot (`useBarCreate`).
  const atFoot = useBarCreate(creates ? create : null);
  // None on the team, or none I see: with nothing over the page but what the empty place says.
  const nobody = !team.loading && agents.length === 0;
  /** The bar while agents are picked: how many, and what may change on them. */
  const choice = (ids: ReadonlySet<string>) => {
    const picked = agents.filter((a) => ids.has(a.id));
    const title = picked.length > 0 ? t("newChannel.selected", { count: picked.length }) : t("team.list.bulk.select");
    const changes = changesOf(picked);
    const change: HeaderAction = {
      icon: "pen",
      sf: "pencil",
      text: true,
      label: t("agentsBulk.change"),
      disabled: picked.length === 0 || busy,
      menu: changes,
      // A pane's own bar has no menu of the system's: the same choices at the finger.
      onPress: () => chooseAction(title, changes, t("common.cancel")),
    };
    return { title, onClose: end, actions: [change] };
  };
  /** And while archived ones are: they come back. */
  const returning = (ids: ReadonlySet<string>) => {
    const picked = archived.filter((a) => ids.has(a.id));
    const restore: HeaderAction = {
      icon: "undo",
      sf: "arrow.uturn.backward",
      text: true,
      label: t("team.restore"),
      disabled: picked.length === 0 || bringBack.busy,
      onPress: () => void bringBack.restore(picked).then((left) => leave(ids, left)),
    };
    const title = picked.length > 0 ? t("newChannel.selected", { count: picked.length }) : t("team.list.bulk.select");
    return { title, onClose: end, actions: [restore] };
  };
  return (
    <PlaceScreen
      title={t("mobile.agents.title")}
      create={creates && !atFoot ? [tabCreateAction(create)] : undefined}
      pull={pull}
      picking={back ? returning(back) : picks ? choice(picks) : null}
      shows={filter}
      grows={{ of: `${orgId} ${listed}`, more }}
    >
      <BackClears filtered={filter !== "all" && !allPicks} onWhole={showAll} />
      {team.missing ? (
        <LoadFailed error={team.error} onRetry={() => void team.refetch()} size="page" />
      ) : nobody ? (
        <>
          {/* Agents there are, none of them for me: nothing here is mine to start. */}
          {dir.agents.length > 0 ? (
            <FirstUse place="agentsForYou" acts={false} />
          ) : (
            <FirstUse
              place="agents"
              acts={creates}
              label={t("mobile.homeNow.first.create")}
              onPress={() => router.push("/new-agent")}
            />
          )}
          {archived.length > 0 ? (
            // Folded until asked for, with how many: nobody works with an archived agent.
            <CollapsibleSection title={archivedTitle} collapsed={folded} onToggle={() => setFolded((was) => !was)}>
              <ArchivedAgents agents={archived} />
            </CollapsibleSection>
          ) : null}
        </>
      ) : (
        <>
          {/* While agents are picked, only what is picked from answers. */}
          <Locked when={allPicks !== null}>
            <AtWorkStrip
              key={orgId}
              states={states}
              work={team.work}
              ready={team.ready}
              afresh={pull.refreshing}
              onMissing={setNoManager}
              doors={doors}
            />
          </Locked>
          {/* The words and their list go up as the last card over them leaves, and down as the first one comes. By time,
              as in the inbox: what comes is timed to find its place free. */}
          <Animated.View layout={reduced ? undefined : MOVES_WITH}>
            <AgentsFilters
              value={filter}
              onChange={(next) => {
                if (back) end();
                choose(next);
              }}
              working={agents.filter((a) => isAtWork(states.get(a.id))).length}
              orders={orders}
              order={order}
              onOrder={kept.choose}
              underWay={!noManager}
              team={!isPersonal(org)}
              onPick={
                allPicks || (filter !== "archived" && mayPick.size === 0) ? null : () => begin(filter === "archived")
              }
              archived={picks || archived.length === 0 ? null : archivedTitle}
            />
            {team.failed ? <RetryLine onRetry={() => void team.refetch()} /> : null}
            <View>
              {load.skeleton ? (
                <SkeletonOver leaving={load.landing}>
                  <SkeletonList rows={6} />
                </SkeletonOver>
              ) : null}
              {team.loading ? null : (
                <StepsAside aside={listed !== "all"}>
                  <TeamRows
                    key={orgId}
                    sections={whole.sections}
                    land={load.landing}
                    folded={folds.collapsed}
                    onFold={folds.toggle}
                    onHeld={can(org, "manage_agents") && !picks ? sectorMenu : undefined}
                  >
                    {rowOf}
                  </TeamRows>
                </StepsAside>
              )}
              {listed === "all" ? null : (
                <TakesOver key={listed}>
                  {!part ? (
                    <Locked when={bringBack.busy}>
                      <ArchivedAgents agents={archived.slice(0, some.rows)} picks={back} onPick={pick} />
                    </Locked>
                  ) : part.sections.length > 0 ? (
                    <TeamRows sections={part.sections}>{rowOf}</TeamRows>
                  ) : (
                    <NoneHere
                      title={t(listed === "working" ? "taskManager.empty.title" : "mobile.agents.filter.noneFree")}
                    />
                  )}
                </TakesOver>
              )}
            </View>
          </Animated.View>
        </>
      )}
    </PlaceScreen>
  );
}

const NOBODY: readonly string[] = [];

/**
 * Which of the agents show: the whole team each time the app opens, and in another workspace. The word answers the
 * finger at once (`filter`) and the list follows (`listed`), so a long one never holds it. The archived ones give way to
 * the team once none is left.
 */
function useShown(orgId: string, hasArchived: boolean) {
  const [held, setHeld] = useState<{ of: string; filter: TeamFilter }>({ of: orgId, filter: "all" });
  const late = useDeferredValue(held);
  const shownBy = ({ of, filter }: typeof held): TeamFilter =>
    of !== orgId || (filter === "archived" && !hasArchived) ? "all" : filter;
  const choose = useCallback((filter: TeamFilter) => setHeld({ of: orgId, filter }), [orgId]);
  return { filter: shownBy(held), listed: shownBy(late), choose };
}

/** The order the person chose on this phone, for every workspace; null before the first time. */
function useKeptOrder() {
  const [order, setOrder] = useState<TeamOrder | null>(() => keptOrder(readValueSync(STORED.agentsOrder)));
  const choose = useCallback((next: TeamOrder) => {
    setOrder(next);
    void writeValue(STORED.agentsOrder, next);
  }, []);
  return { order, choose };
}

/**
 * The agents being picked, null while none are: in this workspace alone, whatever it is changed to meanwhile. `away`:
 * they are archived ones.
 */
function usePicks(orgId: string) {
  const [held, setHeld] = useState<{ of: string; away: boolean; ids: ReadonlySet<string> } | null>(null);
  const begin = useCallback((away = false) => setHeld({ of: orgId, away, ids: new Set() }), [orgId]);
  const end = useCallback(() => setHeld(null), []);
  // An answer about `ids` keeps `left` picked, or ends it: nothing once they were let go or others are being picked.
  const leave = useCallback(
    (ids: ReadonlySet<string>, left: readonly string[]) =>
      setHeld((now) => (now?.ids !== ids ? now : left.length > 0 ? { ...now, ids: new Set(left) } : null)),
    [],
  );
  const pick = useCallback(
    (id: string) =>
      setHeld((now) => {
        if (!now) return now;
        const ids = new Set(now.ids);
        if (!ids.delete(id)) ids.add(id);
        return { ...now, ids };
      }),
    [],
  );
  const here = held?.of === orgId ? held : null;
  return { picks: here?.ids ?? null, away: here?.away ?? false, begin, end, leave, pick };
}

/** Android's back ends what is going on in the place before it leaves it, while the place is the one in front. */
function useBackEnds(on: boolean, end: () => void) {
  useFocusEffect(
    useCallback(() => {
      if (!on) return;
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        end();
        return true;
      });
      return () => sub.remove();
    }, [on, end]),
  );
}

/**
 * The agents' rows, each department's under its heading, which folds them away (remembered on this phone, for every
 * workspace). All of them stand in one list, the headings too, so an agent that goes from one part of it to another
 * travels there.
 */
function TeamRows({
  sections,
  land = false,
  folded = NOBODY,
  onFold,
  onHeld,
  children: rowOf,
}: {
  sections: readonly TeamSection[];
  land?: boolean;
  folded?: readonly string[];
  onFold?: (groupId: string) => void;
  /** A department's menu, for who may change it. */
  onHeld?: ((group: AgentGroup) => void) | undefined;
  children: (agent: Agent, index: number) => ReactNode;
}) {
  const { t } = useTranslation();
  const shown = sections.map(({ group, agents }) => ({
    group,
    agents: group && folded.includes(group.id) ? [] : agents,
  }));
  const moves = shown.reduce((sum, { agents }) => sum + agents.length, 0) <= MOVING_ROWS;
  let index = 0;
  return (
    // As the whole list comes and goes, no row has a motion of its own.
    <LayoutAnimationConfig skipEntering skipExiting>
      <View collapsable={false}>
        {shown.flatMap(({ group, agents }) => [
          ...(group
            ? [
                <CollapsibleSection
                  key={`group ${group.id}`}
                  roomy
                  title={group.name}
                  collapsed={folded.includes(group.id)}
                  onToggle={() => onFold?.(group.id)}
                  {...(onHeld
                    ? {
                        menu: {
                          label: t("agentGroups.options", { name: group.name }),
                          onPress: () => onHeld(group),
                        },
                      }
                    : {})}
                />,
              ]
            : []),
          ...agents.map((agent) => {
            const at = index++;
            return (
              <LandRow key={agent.id} land={land} index={at} moves={moves} folds>
                {rowOf(agent, at)}
              </LandRow>
            );
          }),
        ])}
      </View>
    </LayoutAnimationConfig>
  );
}

/**
 * The agent just created here, greeted once with Agentes in front: its row comes in and the others look at it for
 * `ARRIVAL_LOOK_MS`, then the list is the list again. Until then its row keeps its room with nobody in it (`here`
 * false), so it is never seen before it comes. Null when there is no one to greet.
 */
function useGreeting(drawn: readonly string[]): { id: string; here: boolean } | null {
  const arrived = useArrived();
  const [greeting, setGreeting] = useState<string | null>(null);
  const due = arrived !== null && drawn.includes(arrived) ? arrived : null;
  useFocusEffect(
    useCallback(() => {
      if (!due) return;
      setGreeting(due);
      clearArrived(due);
    }, [due]),
  );
  useEffect(() => {
    if (!greeting) return;
    const done = setTimeout(() => setGreeting(null), ARRIVAL_LOOK_MS);
    return () => clearTimeout(done);
  }, [greeting]);
  if (greeting) return { id: greeting, here: true };
  return due ? { id: due, here: false } : null;
}
