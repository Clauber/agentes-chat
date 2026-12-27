import { type ComputerSetup, keys } from "@agenteschat/client";
import { pageHidden } from "@agenteschat/ui/sight";
import { hashKey, type Query, type QueryClient } from "@tanstack/react-query";

/** What isn't read first waits this long, at random: a restart brings everyone's tabs back at once. */
export const REST_AFTER_MS = [5_000, 30_000] as const;
export const FIRST_AT_ONCE = 6;
export const REST_AT_ONCE = 3;
/** A read out this long gives its place to the next: one with no answer holds nobody back. */
const SLOW_MS = 3_000;
/** Shown, or back on the network, this short a time ago: the tab catches up at a moment of its own, not everyone's. */
const OWN_MOMENT_MS = 60_000;

const isPage = ({ queryKey: k }: Query) => k[2] === "channel" && k[4] === "messages";
/**
 * What may hold something a person must act on or answers right away: the inbox, missions to decide, asks to talk to an
 * agent, an agent asking for help on its screen, requests to join, a live call, the open task's comments, a computer
 * still being set up.
 */
const waitsOnSomeone = ({ queryKey: k, state }: Query) =>
  (k[2] === "notifications" && (k[3] === "waiting" || k[3] === "list")) ||
  (k[2] === "missions" &&
    (k[3] === "list" || (k[3] === "part" && ["decisions", "reviews", "joinRequests"].includes(k[5] as string)))) ||
  k[2] === "talk-asks" ||
  (k[2] === "browser" && k.includes("handoff")) ||
  (k[2] === "invitations" && k[3] === "join-requests") ||
  (k[2] === "calls" && k[3] === "live" && k.length === 4) ||
  (k[2] === "issues" && k[3] === "activity") ||
  (k[2] === "computer-setup" && (state.data as ComputerSetup | undefined)?.state !== "ready");
/**
 * What a conversation shows besides its messages: who is in it, its follow-ups, its thread lines, who read it, its
 * cards. Its own reads can't be left for later: its news wait for those under way (`catchUpChannel`), and a second gap
 * may fall among them.
 */
const isInConversation = ({ queryKey: k }: Query) =>
  ["channel", "threads", "dmReads", "choices", "polls", "blocks"].includes(k[2] as string) ||
  (k[2] === "artifacts" && k[3] === "one") ||
  (k[2] === "approvals" && k.length === 4);

/**
 * What this tab reads again once its socket is back (`RealtimeConnection.onCatchUp`): everything on screen, each query
 * by its own rules (`refetchQueries`), but in order and a few at a time. First the conversation, what waits on the
 * person, the lists of the sidebar and `me`; the rest later (`REST_AFTER_MS`). A hidden tab reads only what its title
 * and the app's badge count, and the rest when it shows.
 */
export function createCatchUp(
  qc: QueryClient,
  orgId: string,
  {
    restAfterMs: [from, to] = REST_AFTER_MS,
    slowMs = SLOW_MS,
    hidden = pageHidden,
  }: { restAfterMs?: readonly [number, number]; slowMs?: number; hidden?: () => boolean } = {},
) {
  const cache = qc.getQueryCache();
  const hashes = (...lists: ((orgId: string) => readonly unknown[])[]) => new Set(lists.map((k) => hashKey(k(orgId))));
  const counted = hashes(keys.channels, keys.dms, keys.notificationCount);
  const shared = hashes(
    keys.channels,
    keys.dms,
    keys.notificationCount,
    keys.unreadThreads,
    keys.approvals,
    keys.agents,
    keys.formerAgents,
    keys.agentStatus,
    keys.working,
    keys.members,
    keys.roles,
    keys.machineOutages,
    keys.sidebarView,
  );
  const isOurs = ({ queryKey: k }: Query) => k[0] === keys.me[0] || (k[0] === "org" && k[1] === orgId);
  const FIRST = [
    (q: Query) => isPage(q) || (q.queryKey[2] === "channel" && q.queryKey[4] === "thread"),
    (q: Query) => isInConversation(q) && !shared.has(q.queryHash),
    waitsOnSomeone,
    (q: Query) => shared.has(q.queryHash),
    (q: Query) => q.queryKey[0] === keys.me[0],
  ];

  /**
   * On screen at a gap and not read since, and whether it stays marked out of date until it is. Not so a conversation's
   * page after a short gap: kept live, it asks only for what is new, and its whole answer could undo a live change. A
   * hidden tab's is, since it reads later: messages heard until then are newer than what the gap hid.
   */
  const due = new Map<Query, boolean>();
  /** Asked for since the last gap: an earlier answer may lack what the gap hid. */
  let fresh = new WeakSet<Query>();
  /** Written while a change of the person's is on its way: refused, it puts back what was there, older than any read. */
  let tapped = new WeakSet<Query>();
  let round: symbol | null = null;
  let shownAt = Number.NEGATIVE_INFINITY;

  const offCache = cache.subscribe((e) => {
    if (e.type === "removed") due.delete(e.query);
    if (e.type !== "updated") return;
    const { action, query } = e;
    const byHand = action.type === "success" && action.manual;
    if (byHand && qc.isMutating() > 0) tapped.add(query);
    // A list's next page says nothing of those it already has.
    if (action.type === "fetch") fresh[action.meta?.fetchMore ? "delete" : "add"](query);
    const answered = action.type === "error" || (action.type === "success" && !byHand);
    if (answered && fresh.has(query) && !tapped.has(query)) due.delete(query);
    // An event's or a tap's change isn't the read it still owes, and took its mark away.
    else if (due.get(query)) query.invalidate();
  });
  // The change is over: what it wrote or stopped is read now, if still owed, and whole: what is new says nothing of what
  // a refusal put back.
  const offChanges = qc.getMutationCache().subscribe(() => {
    if (qc.isMutating() > 0) return;
    const again = [...due.keys()].filter((q) => tapped.has(q) || fresh.has(q));
    for (const q of again)
      if (tapped.has(q)) {
        due.set(q, true);
        q.invalidate();
      }
    tapped = new WeakSet();
    for (const q of again) void read(q);
  });

  const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const read = (q: Query) => {
    if (!due.has(q) || (hidden() && !counted.has(q.queryHash))) return;
    if (!q.isActive()) {
      // Still owed: an event's change would take the mark away before it shows again.
      due.set(q, true);
      return q.invalidate();
    }
    if (tapped.has(q)) return;
    // Asked for since the gap and still out: that answer will do.
    if (q.state.fetchStatus === "idle" || !fresh.has(q))
      return qc.refetchQueries({ queryKey: q.queryKey, exact: true });
  };
  const start = async (wait: number) => {
    const mine = Symbol();
    round = mine;
    const readAll = (queue: Query[], atOnce: number) =>
      Promise.all(
        Array.from({ length: atOnce }, async () => {
          for (let q = queue.shift(); q && round === mine; q = queue.shift())
            await Promise.race([read(q), pause(slowMs)]);
        }),
      );
    if (!hidden())
      await readAll(
        FIRST.flatMap((is) => [...due.keys()].filter(is)),
        FIRST_AT_ONCE,
      );
    await pause(wait);
    await readAll([...due.keys()], REST_AT_ONCE);
  };

  return {
    /** The socket is back. `full`: anything kept may be old, else only what is on screen (`onCatchUp`). */
    run: (full: boolean) => {
      fresh = new WeakSet();
      if (full) {
        // Reactions heard live may be stale now: the refetched message lists carry them again.
        qc.removeQueries({ queryKey: ["org", orgId, "reactions"] });
        void qc.invalidateQueries({ refetchType: "none", predicate: isOurs });
      }
      for (const q of cache.findAll({ type: "active", predicate: isOurs })) {
        const marked = due.get(q) || full || hidden() || !isPage(q);
        due.set(q, marked);
        if (marked) q.invalidate();
      }
      const own = !hidden() && Date.now() - shownAt < OWN_MOMENT_MS;
      void start(own ? 0 : from + Math.random() * (to - from));
    },
    /** The tab shows again, or its network is back: what it still owes is read now. */
    shown: () => {
      if (hidden()) return;
      shownAt = Date.now();
      // After the screens' own listeners: a conversation reads the news of the gap only while its page isn't being read,
      // and the page may ask only for what came after a message heard since.
      if (due.size > 0) void pause(0).then(() => start(0));
    },
    stop: () => {
      round = null;
      due.clear();
      offCache();
      offChanges();
    },
  };
}
