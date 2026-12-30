import type { ThreadTab } from "@agenteschat/client";
import { MISSIONS_RETIRED } from "@agenteschat/client/lib/missions-retired";

// Apart from the threads page so the route's search check doesn't load the page itself.

const TABS = ["all", "working", "missions", "closed", "archived"] as const satisfies readonly ThreadTab[];
export type ThreadsTab = (typeof TABS)[number];
/** No "Missões" since they were retired (ADR 0029, addendum of 2026-12-29): an old `?tab=missions` opens "Todas". */
export const THREAD_TABS: readonly ThreadsTab[] = TABS.filter((tab) => tab !== "missions" || !MISSIONS_RETIRED);
