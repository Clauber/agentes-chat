import { keys, noRoute, useApi, useMe } from "@agenteschat/client";
import { hashKey, useQueries, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { usePlace } from "@/lib/server";
import { INACTIVE_GRACE_MS, useAppActive } from "@/lib/useAppActive";
import { useOrgGate } from "@/providers/org";
import { useSession } from "@/providers/session";
import { router } from "@/ui/navigation";
import { AfterLaunch } from "../launch/after-launch";
import { useShown } from "../launch/launched";
import { widgetHref } from "../links/logic";
import { useConnection, useDirectory } from "../shared/hooks";
import { cardLook } from "./appearance";
import { refreshInBackground } from "./background";
import { homeCard } from "./card";
import { type Change, type Choice, type HomeStore, inScope, onWidgetError, type WidgetScope } from "./logic";
import { homeWidgets } from "./store";
import { scheduleHomeWidgets } from "./task";

/** A cached workspace can arrive before its session. Never use another person's cache to fill these widgets. */
export function useWidgetScope(): WidgetScope | null {
  const place = usePlace();
  const session = useSession();
  const { state } = useOrgGate();
  const user = useMe().data?.user;
  const userId = user?.id === session.user?.id && !user?.deletion ? user?.id : null;
  const orgId = state?.org?.standing?.state === "suspended" ? null : state?.orgId;
  return useMemo(() => (userId && orgId ? { place, userId, orgId } : null), [place, userId, orgId]);
}

/** A pressed widget of another account or server, opened once the app is there: that draws the whole app anew. */
let next: Choice | null = null;
export const openWidgetNext = (choice: Choice) => {
  next = choice;
};

/** Mounted through sign-out and account changes. No dashboard queries unless the person has opted in. */
export function HomeWidgetWork() {
  return homeWidgets ? <ActiveWidgets store={homeWidgets} /> : null;
}

function ActiveWidgets({ store }: { store: HomeStore }) {
  const place = usePlace();
  const session = useSession();
  const gate = useOrgGate();
  const scope = useWidgetScope();
  const choices = useSyncExternalStore(store.subscribe, store.choices);
  const selected = useMemo(() => choices.filter((c) => inScope(c, scope)), [choices, scope]);
  useLayoutEffect(() => {
    if (session.pending) return;
    if (!session.signedIn) store.signOut(place);
    else if (!gate.loading) store.activate(scope);
  }, [store, place, scope, gate.loading, session.pending, session.signedIn]);
  const enabled = choices.length > 0;
  useEffect(() => scheduleHomeWidgets(enabled), [enabled]);
  const shown = useShown();
  useEffect(() => {
    if (!scope || !shown || !next) return;
    const { widgetId } = next;
    const here = inScope(next, scope);
    next = null;
    // Once the app's stacks are up, with the tabs under it.
    if (here) setTimeout(() => router.push(widgetHref(widgetId), { withAnchor: true }), 0);
  }, [scope, shown]);
  return (
    <>
      {session.signedIn ? (
        <AfterLaunch>
          <Team key={session.user?.id} store={store} place={place} />
        </AfterLaunch>
      ) : null}
      {scope && selected.length > 0 ? <Follow store={store} scope={scope} selected={selected} /> : null}
      {choices.length > selected.length ? (
        <AfterLaunch>
          <Elsewhere scope={scope} />
        </AfterLaunch>
      ) : null}
    </>
  );
}

/**
 * Hands the widget its key to the person's agents. Asked for once with the app in front, and again as it comes back
 * after no answer: what the widget has keeps working until then.
 */
function Team({ store, place }: { store: HomeStore; place: string }) {
  const api = useApi();
  const { language } = useTranslation().i18n;
  const active = useAppActive(INACTIVE_GRACE_MS);
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    if (!active || key) return;
    let here = true;
    api.push.homeWidgetKey().then(
      (given) => here && setKey(given),
      (error) => here && noRoute(error) && store.showTeam(place, null),
    );
    return () => {
      here = false;
    };
  }, [api, active, key, store, place]);
  useEffect(() => {
    if (key) store.showTeam(place, { key, language });
  }, [store, place, key, language]);
  return null;
}

/** Other workspaces, accounts and servers have no screen reading their widgets: read each time the app comes back. */
function Elsewhere({ scope }: { scope: WidgetScope | null }) {
  const active = useAppActive(INACTIVE_GRACE_MS);
  useEffect(() => {
    if (active) void refreshInBackground((choice) => !inScope(choice, scope));
  }, [active, scope]);
  return null;
}

/**
 * Share each widget's query with its screen. dashboard.widget events already invalidate that key. Re-read on
 * return even with the board closed, and after a board's audience changes. Never call the paid refresh action.
 */
function Follow({ store, scope, selected }: { store: HomeStore; scope: WidgetScope; selected: Choice[] }) {
  const api = useApi();
  const qc = useQueryClient();
  const connection = useConnection();
  const dir = useDirectory();
  const { t, i18n } = useTranslation();
  const { orgId } = scope;
  const changes = useQueries({
    queries: selected.map(({ widgetId }) => ({
      queryKey: keys.widget(orgId, widgetId),
      queryFn: () => api.dashboards.widget(orgId, widgetId),
      refetchOnWindowFocus: "always" as const,
      refetchOnMount: "always" as const,
      retry: false,
    })),
    combine: (results): Change[] => {
      const changes: Change[] = [];
      for (const [i, choice] of selected.entries()) {
        const result = results[i];
        const { key } = choice;
        if (result?.isError) {
          const action = onWidgetError(result.error);
          if (action !== "keep") changes.push({ key, action });
        } else if (result?.isFetchedAfterMount && result.data?.id === choice.widgetId) {
          const w = result.data;
          if (w.draft) {
            changes.push({ key, action: "forget" });
            continue;
          }
          const look = cardLook(dir, w.agentId);
          changes.push({ key, dashboardId: w.dashboardId, card: homeCard(key, w, look, i18n.language, (k) => t(k)) });
        }
      }
      return changes;
    },
  });

  useEffect(() => {
    if (changes.length) store.update(scope, changes);
  }, [store, scope, changes]);

  useEffect(() => {
    // Removing a widget (here or by live event) drops its query instead of refetching it. So does clearing all the
    // app has read: only the server says which one it was.
    const cache = qc.getQueryCache();
    const byQuery = new Map(selected.map((c) => [hashKey(keys.widget(orgId, c.widgetId)), c.key]));
    const stop = cache.subscribe((event) => {
      if (event.type !== "removed") return;
      const dropped = byQuery.get(event.query.queryHash);
      if (dropped) void refreshInBackground(({ key }) => key === dropped);
    });
    const off = connection?.onUserEvent((event) => {
      if (event.type !== "dashboard.changed" || !("dashboardId" in event)) return;
      for (const choice of selected) {
        if (choice.dashboardId === event.dashboardId)
          void qc.invalidateQueries({ queryKey: keys.widget(orgId, choice.widgetId) });
      }
    });
    return () => {
      stop();
      off?.();
    };
  }, [connection, orgId, qc, selected]);

  return null;
}
