import { expect, jest, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { UNREAD_REFRESH_MS, UNREAD_SPREAD_MS } from "../src/api/queries";
import type { AppNotification, WaitingItem, WaitingList } from "../src/index";
import { applyNotificationEvent, dropNotification, keys } from "../src/index";
import { canClearAll, type NotificationPages } from "../src/lib/notifications";

const item = { id: "n1", kind: "mention", doneAt: "2026-10-16T04:00:00.000Z" } as AppNotification;
const pages = (items = [item]): NotificationPages => ({
  pages: [{ items, counts: { all: 0, mentions: 0, waiting: 0, unread: 0, reactions: 0 }, nextCursor: null }],
  pageParams: [null],
});
const doneIds = (qc: QueryClient) =>
  qc.getQueryData<NotificationPages>(keys.notificationList("o1", "done"))?.pages[0]?.items.map((n) => n.id);

test("the removed event leaves Concluídas alone; a drop the page asks for (answered, passed) leaves it too", () => {
  const qc = new QueryClient();
  qc.setQueryData(keys.notificationList("o1", "done"), pages());
  applyNotificationEvent(qc, "o1", { type: "notification.removed", id: "n1" });
  expect(doneIds(qc)).toEqual(["n1"]);
  dropNotification(qc, "o1", "n1");
  expect(doneIds(qc)).toEqual([]);
});

test("an event about the inbox isn't a read of it: the list is still to be read again, and as old as it was", () => {
  const qc = new QueryClient();
  const all = keys.notificationList("o1", "all");
  const waits = { ...item, doneAt: null, updatedAt: "2026-10-16T04:00:00.000Z", source: {} } as AppNotification;
  const came = { ...waits, id: "n2", updatedAt: "2026-10-16T05:00:00.000Z" };
  qc.setQueryData(all, pages([waits]), { updatedAt: 1_000 });
  void qc.invalidateQueries({ queryKey: all });
  for (const event of [
    { type: "notification.counts" as const, unread: 3, waiting: 1 },
    { type: "notification.upserted" as const, notification: came },
    { type: "notification.removed" as const, id: "n2" },
  ]) {
    applyNotificationEvent(qc, "o1", event);
    expect(qc.getQueryState(all)).toMatchObject({ dataUpdatedAt: 1_000, isInvalidated: true });
  }
  expect(qc.getQueryData<NotificationPages>(all)?.pages[0]?.counts).toMatchObject({ unread: 3, waiting: 1 });
});

test("what an event says stays when a read that left before it lands, and one that knows better wins", async () => {
  const qc = new QueryClient();
  const all = keys.notificationList("o1", "all");
  const row = (id: string, at: string, more = {}) =>
    ({ ...item, id, doneAt: null, readAt: null, updatedAt: at, createdAt: at, source: {}, ...more }) as AppNotification;
  const [old, gone] = [row("old", "2026-10-16T01:00:00.000Z"), row("gone", "2026-10-16T02:00:00.000Z")];
  let answer = (_: NotificationPages) => {};
  const stop = new QueryObserver(qc, {
    queryKey: all,
    queryFn: () => new Promise<NotificationPages>((resolve) => (answer = resolve)),
  }).subscribe(() => {});
  answer(pages([gone, old]));
  await new Promise((r) => setTimeout(r));
  void qc.invalidateQueries({ queryKey: all });
  const came = row("came", "2026-10-16T05:00:00.000Z");
  applyNotificationEvent(qc, "o1", { type: "notification.upserted", notification: came });
  applyNotificationEvent(qc, "o1", { type: "notification.removed", id: "gone" });
  applyNotificationEvent(qc, "o1", {
    type: "notification.upserted",
    notification: { ...old, updatedAt: "2026-10-16T03:00:00.000Z" },
  });
  // The answer was made before the first two, and after `old` was read on another device.
  const readSince = { ...old, readAt: "2026-10-16T04:00:00.000Z", updatedAt: "2026-10-16T04:00:00.000Z" };
  answer(pages([gone, readSince]));
  await new Promise((r) => setTimeout(r));
  expect(qc.getQueryData<NotificationPages>(all)?.pages[0]?.items).toEqual([came, readSince]);
  stop();
});

test("read, finished or put off elsewhere while the inbox is being read, a notice stays so when that answer lands", async () => {
  const at = "2026-10-16T05:00:00.000Z";
  const waits = {
    ...item,
    doneAt: null,
    readAt: null,
    snoozedUntil: null,
    updatedAt: at,
    source: {},
  } as AppNotification;
  const later = new Date(Date.now() + 3_600_000).toISOString();
  const shown = async (mark: Partial<AppNotification>) => {
    const qc = new QueryClient();
    const all = keys.notificationList("o1", "all");
    let answer = (_: NotificationPages) => {};
    qc.setQueryData(all, pages([waits]));
    const stop = new QueryObserver(qc, {
      queryKey: all,
      queryFn: () => new Promise<NotificationPages>((resolve) => (answer = resolve)),
    }).subscribe(() => {});
    // None of the three moves a notice in time: what the server says of it is as new as before.
    applyNotificationEvent(qc, "o1", { type: "notification.upserted", notification: { ...waits, ...mark } });
    answer(pages([waits]));
    await new Promise((r) => setTimeout(r));
    stop();
    return qc.getQueryData<NotificationPages>(all)?.pages[0]?.items;
  };
  expect(await shown({ readAt: at })).toEqual([{ ...waits, readAt: at }]);
  expect(await shown({ doneAt: at })).toEqual([]);
  expect(await shown({ snoozedUntil: later })).toEqual([]);
});

test("a list whose read gave up still says so after an event, so it is asked for again once there is a network", async () => {
  const qc = new QueryClient();
  const all = keys.notificationList("o1", "all");
  const waits = { ...item, doneAt: null, updatedAt: "2026-10-16T04:00:00.000Z", source: {} } as AppNotification;
  qc.setQueryData(all, pages([waits]), { updatedAt: 1_000 });
  await qc.prefetchQuery({ queryKey: all, queryFn: () => Promise.reject(new Error("offline")), retry: false });
  applyNotificationEvent(qc, "o1", { type: "notification.counts", unread: 3, waiting: 1 });
  expect(qc.getQueryState(all)).toMatchObject({ status: "error", dataUpdatedAt: 1_000 });
  expect(qc.getQueryData<NotificationPages>(all)?.pages[0]?.counts).toMatchObject({ unread: 3 });
});

test("a burst of removed events (Concluir todas) reads what waits on me and Concluídas once each", async () => {
  const qc = new QueryClient();
  const fetches: string[] = [];
  const watch = (key: readonly unknown[], name: string) =>
    new QueryObserver(qc, {
      queryKey: key,
      queryFn: async () => {
        fetches.push(name);
        await new Promise((r) => setTimeout(r, 5));
        return name === "done" ? pages() : { items: [], count: 0 };
      },
    }).subscribe(() => {});
  const stop = [watch(keys.waiting("o1"), "waiting"), watch(keys.notificationList("o1", "done"), "done")];
  await new Promise((r) => setTimeout(r, 20));
  fetches.length = 0;
  for (const id of ["a", "b", "c", "d", "e"]) applyNotificationEvent(qc, "o1", { type: "notification.removed", id });
  await new Promise((r) => setTimeout(r, 20));
  expect(fetches.sort()).toEqual(["done", "waiting"]);
  for (const off of stop) off();
});

test("what is answered while the list of what waits is being read stays out of it, and what is asked then gets in", async () => {
  const qc = new QueryClient();
  const key = keys.waiting("o1");
  const waits = (id: string) => ({ id, kind: "change_request" }) as WaitingItem;
  const list = (...ids: string[]): WaitingList => ({ items: ids.map(waits), count: ids.length });
  const answers: ((_: WaitingList) => void)[] = [];
  const stop = new QueryObserver(qc, {
    queryKey: key,
    queryFn: () => new Promise<WaitingList>((resolve) => answers.push(resolve)),
  }).subscribe(() => {});
  const land = async (now: WaitingList) => {
    answers.at(-1)?.(now);
    await new Promise((r) => setTimeout(r));
  };
  const ids = () => qc.getQueryData<WaitingList>(key)?.items.map((i) => i.id);
  await land(list("a", "b"));
  // Two cards decided one after the other: the read the first one asked for left before the second was.
  applyNotificationEvent(qc, "o1", { type: "notification.removed", id: "a" });
  expect(ids()).toEqual(["b"]);
  applyNotificationEvent(qc, "o1", { type: "notification.removed", id: "b" });
  expect(ids()).toEqual([]);
  await land(list("b"));
  expect(qc.getQueryData<WaitingList>(key)).toEqual(list());
  // And one asked while a read is out: that answer doesn't have it, so it is read once more.
  applyNotificationEvent(qc, "o1", { type: "notification.removed", id: "gone" });
  const came = { ...item, id: "c", kind: "change_request", waiting: true, doneAt: null, source: {} } as AppNotification;
  applyNotificationEvent(qc, "o1", { type: "notification.upserted", notification: came });
  const before = answers.length;
  await land(list());
  expect(answers.length).toBe(before + 1);
  await land(list("c"));
  expect(ids()).toEqual(["c"]);
  stop();
});

test("a question in another conversation refreshes the Threads badge when asked or resolved", () => {
  jest.useFakeTimers();
  try {
    const qc = new QueryClient();
    const badge = keys.unreadThreads("o1");
    const question = { ...item, kind: "agent_question", doneAt: null, waiting: true } satisfies AppNotification;
    qc.setQueryData(badge, { count: 0, waiting: 0 });
    applyNotificationEvent(qc, "o1", {
      type: "notification.upserted",
      notification: { ...question, id: "n2", source: { channelId: "c1" } },
    });
    applyNotificationEvent(qc, "o1", { type: "notification.removed", id: "n2" });
    jest.advanceTimersByTime(UNREAD_REFRESH_MS + UNREAD_SPREAD_MS);
    expect(qc.getQueryState(badge)?.isInvalidated).toBe(false);
    applyNotificationEvent(qc, "o1", {
      type: "notification.upserted",
      notification: { ...question, source: { channelId: "c1", threadId: "t1" } },
    });
    expect(qc.getQueryState(badge)?.isInvalidated).toBe(true);

    qc.setQueryData(badge, { count: 0, waiting: 1 });
    applyNotificationEvent(qc, "o1", { type: "notification.removed", id: item.id });
    jest.advanceTimersByTime(UNREAD_REFRESH_MS + UNREAD_SPREAD_MS);
    expect(qc.getQueryState(badge)?.isInvalidated).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

test("Concluir todas has something to move only beyond what waits on the person", () => {
  const counts = { all: 3, mentions: 1, waiting: 1, unread: 2, reactions: 0 };
  const loaded = [{ waiting: true }, { waiting: false }];
  expect(canClearAll("all", counts, loaded)).toBe(true);
  expect(canClearAll("all", { ...counts, all: 1 }, loaded)).toBe(false);
  // The one mention is the question waiting on the person: nothing to move.
  expect(canClearAll("mentions", counts, [{ waiting: true }])).toBe(false);
  expect(canClearAll("unread", counts, loaded)).toBe(true);
  expect(canClearAll("reactions", counts, [])).toBe(false);
  expect(canClearAll("waiting", counts, loaded)).toBe(false);
  expect(canClearAll("done", counts, loaded)).toBe(false);
  expect(canClearAll("all", undefined, [])).toBe(false);
});
