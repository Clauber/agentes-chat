import {
  type Dashboard,
  frozenBoard,
  keys,
  useDashboard,
  useDashboards,
  useHomeDashboard,
  useRoles,
  useWidget,
  type Widget,
  widgetFailureText,
  widgetWaiting,
  widgetWaitText,
} from "@agenteschat/client";
import { askLabel } from "@agenteschat/client/lib/ai-way-out";
import { relativeTime } from "@agenteschat/client/lib/format";
import { maySetAgentAi, planKeyIntent } from "@agenteschat/client/lib/no-ai";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import { createWidgetModes, widgetModeKey } from "@agenteschat/client/lib/widget-mode";
import type { AgentColorName } from "@agenteschat/ui/agent/engine";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePlace } from "@/lib/server";
import { readValueSync, STORED, writeValueSync } from "@/lib/storage";
import { useOrg } from "@/providers/org";
import { openConnectAi } from "../ai/NoAiCard";
import { usePlanHold } from "../ai/parts";
import { placesOf, withPlace } from "../me/logic";
import { useAskAdmin } from "../shared/AdminAsk";
import { useDirectory, useMeId, useNow, useOrgId, useOwnerRoles } from "../shared/hooks";
import { agentLook } from "../shared/logic";
import { ownerNameIn } from "../shared/owner";
import { pickOne } from "../shared/PickerSheet";
import { type BoardChoice, destinationsOf, HOME, heldWidget, realBoardId, SEEN_ICON, type WidgetHere } from "./logic";

const modes = createWidgetModes(
  () => readValueSync(STORED.colorfulWidgets),
  (value) => writeValueSync(STORED.colorfulWidgets, value),
);

/** A personal choice on this device, wherever the widget appears on a board. */
export function useWidgetMode(widgetId: string) {
  return modes.useMode(widgetModeKey(useMeId() ?? "", useOrgId(), widgetId, usePlace()));
}

/** An agent's name and color by id (one that left the team keeps its look on what it made). */
export function useAgentLook(agentId: string | null | undefined): { name: string; color: AgentColorName } {
  const dir = useDirectory();
  const agent = agentId ? dir.anyAgent(agentId) : undefined;
  return { name: agent?.name ?? "", color: agentLook(agent).color };
}

/**
 * A board by id, or My Home (`home`): made the first time it is opened. In a workspace being deleted it offers no
 * change (`frozenBoard`), as on the web. `id` is null while it isn't known which one. `error`: why there is none.
 */
export function useBoard(id: string | null): {
  board: Dashboard | undefined;
  error: unknown;
  refetch: () => Promise<unknown>;
} {
  const { orgId, org } = useOrg();
  const home = useHomeDashboard(orgId, id === HOME);
  const one = useDashboard(orgId, id === HOME ? null : id);
  const q = id === HOME ? home : one;
  return {
    board: q.data && frozenBoard(q.data, org),
    error: q.data ? null : q.error,
    refetch: q.refetch,
  };
}

/**
 * One widget, for its own page: what the board it was opened from holds of it at once, then its own answer, with its
 * updates. Taken out, it stays as it last was while the page leaves. It offers no change while it is a test nobody
 * kept, and in a workspace being deleted. `error`: why its own answer didn't come, or that it is gone.
 */
export function useOneWidget(id: string): {
  widget: WidgetHere | undefined;
  error: unknown;
  refetch: () => Promise<unknown>;
} {
  const { orgId, org } = useOrg();
  const qc = useQueryClient();
  const q = useWidget(orgId, id);
  const [held] = useState(() =>
    heldWidget(
      [
        qc.getQueryData<Dashboard>(keys.dashboardHome(orgId)),
        ...qc.getQueriesData<Dashboard>({ queryKey: [...keys.dashboards(orgId), "one"] }).map(([, board]) => board),
      ],
      id,
    ),
  );
  const last = useRef(held);
  last.current = q.data ?? last.current;
  const w = last.current;
  return {
    widget: w && (org?.deletion || w.draft) ? { ...w, canEdit: false } : w,
    error: q.error,
    refetch: q.refetch,
  };
}

/**
 * The board a widget being made goes on: the one it was asked for on, until the person picks another of those they edit.
 * `at`: its id on the server, null until it is known. `pick`: none while there is only My Home to put it on.
 */
export function useDestination(first: string) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const list = useDashboards(orgId);
  const [picked, setPicked] = useState(first);
  const all = destinationsOf(list.data);
  // A board asked for is only known once the list is: it is never My Home before that.
  const to = all.find((b) => b.id === picked) ?? (list.data ? all[0] : undefined);
  const home = useHomeDashboard(orgId, to?.id === HOME);
  const nameOf = (b: BoardChoice) => b.title ?? t("dashboards.home");
  const pick = async () => {
    const id = await pickOne({
      title: t("dashboards.newWidget.destination"),
      value: to?.id,
      options: all.map((b) => ({ key: b.id, label: nameOf(b), leading: { kind: "icon", name: SEEN_ICON[b.seen] } })),
    });
    if (id) setPicked(id);
  };
  return {
    id: to?.id ?? null,
    name: to ? nameOf(to) : "",
    at: to ? realBoardId(to.id, home.data?.id) : null,
    pick: all.length > 1 ? () => void pick() : undefined,
    error: list.data ? null : list.error,
    refetch: list.refetch,
  };
}

/** The dashboard last looked at in this workspace on this phone (`HOME` for My Home). */
export const lastBoardOf = (orgId: string): string | null => placesOf(readValueSync(STORED.lastBoards))[orgId] ?? null;

export const keepLastBoard = (orgId: string, id: string) =>
  writeValueSync(STORED.lastBoards, withPlace(readValueSync(STORED.lastBoards), orgId, id));

/** The workspace's own roles (not "everyone"), top first: Share's chips and a board's line. */
export function useCustomRoles() {
  const roles = useRoles(useOrgId());
  return useMemo(() => sortRoles((roles.data?.roles ?? []).filter((r) => !isEveryone(r))), [roles.data]);
}

/**
 * What a widget says about itself: why it didn't update, what its refresh waits for ("Waiting for Theo's plan to reset
 * at 13:00", "" when nothing does), and when it last updated ("12 min ago"). `now` moves on every minute, so a wait
 * reads as over once its reset passes, and room on the computer is said once it waited long enough.
 */
export function useWidgetWords() {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const now = useNow(60_000);
  const failure = useCallback(
    (w: Pick<Widget, "failure" | "agentId">) => {
      if (!w.failure) return "";
      const name = dir.anyAgent(w.agentId)?.name ?? "";
      return widgetFailureText(t, w.failure, name);
    },
    [t, dir],
  );
  const wait = useCallback(
    (w: Pick<Widget, "status" | "agentId"> & { wait?: Widget["wait"] }) => {
      const waiting = widgetWaiting({ status: w.status, wait: w.wait ?? null }, now);
      const name = dir.anyAgent(w.agentId)?.name ?? "";
      return waiting ? widgetWaitText(t, i18n.language, waiting, name, new Date(now)) : "";
    },
    [t, i18n.language, dir, now],
  );
  const ago = useCallback((iso: string) => relativeTime(t, i18n.language, iso, new Date(now)), [t, i18n.language, now]);
  return { failure, wait, ago, now, locale: i18n.language };
}

/**
 * What a widget waiting for an AI offers this person (its screen, its card's footer, New widget's test), as the web's:
 * Connect to whoever may set its agent's AI (for the right hand the workspace's, which a build falls back to when the
 * AI of whoever made the widget can't think; on a plan that can't take it, `reason` a plan line, a key:
 * `planKeyIntent`), else who can. Nothing on a billing hold: an AI comes after the plan.
 */
export function useWidgetAiWay(
  agentId: string | null | undefined,
  reason?: string | null,
): { label: string; disabled: boolean; onPress: () => void } | null {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const dir = useDirectory();
  const meId = useMeId();
  const roles = useOwnerRoles();
  const hold = usePlanHold(orgId, org);
  const ask = useAskAdmin({ what: "agent_ai", agentId: agentId ?? "" });
  const agent = agentId ? dir.agentById.get(agentId) : undefined;
  if (!agent || hold) return null;
  if (maySetAgentAi(agent, meId, org))
    return {
      label: t("connectAi.title.any"),
      disabled: false,
      onPress: () => openConnectAi({ agentId: agent.id, ...planKeyIntent(agent, reason) }),
    };
  return { ...ask, label: askLabel(t, agent, ownerNameIn(agent, dir.memberById, roles)) };
}
