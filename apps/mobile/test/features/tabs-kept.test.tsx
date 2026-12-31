import { expect, setSystemTime, test } from "bun:test";
import { type ApiClient, keys, type Message } from "@agenteschat/client";
import { ATLAS_ID, ENG_ID, ORG_ID, phone, press, saved, seedState, settle, show, silent, words } from "../render";
import { approval, notification } from "./fixtures";

const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");
const { AgentsScreen } = await import("../../src/features/agents/AgentsScreen");
const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");
const { DriveScreen } = await import("../../src/features/drive/DriveScreen");
const { OfferApprovals } = await import("../../src/features/ai/OfferApprovals");
const { TeamWeek } = await import("../../src/features/right-hand/TeamWeekCard");
const { useSavedTab } = await import("../../src/features/shared/hooks");
const { signOutOf } = await import("../../src/features/account");
const { savedSnapshotFor, snapshotStoreFor } = await import("../../src/lib/snapshot");

/** A team where Atlas asks for my ok and João wrote to me, with the made-up files in its Drive. */
function team() {
  const state = seedState();
  const asks = { channelId: ENG_ID, approvalId: "waits" };
  state.approvals = [approval({ id: "waits", agentId: ATLAS_ID, channelId: ENG_ID, threadId: null })];
  state.notifications = [
    notification({ id: "n1", source: { channelId: ENG_ID }, actors: [{ type: "user", id: "u-joao" }] }),
    notification({
      id: "n2",
      kind: "approval",
      waiting: true,
      source: asks,
      actors: [{ type: "agent", id: ATLAS_ID }],
    }),
  ];
  return state;
}

/** An inbox with one more page behind the first, which comes once `first` is over. */
function twoPages(api: ApiClient, first = Promise.resolve()) {
  const list = api.notifications.list.bind(api.notifications);
  api.notifications.list = async (orgId, query) => {
    const older = notification({ id: "old", latest: { text: "From long ago" } });
    if (query?.cursor) return { ...(await list(orgId, query)), items: [older], nextCursor: null };
    await first;
    return { ...(await list(orgId, query)), nextCursor: "more" };
  };
}

const TABS = { Conversas: ChatsScreen, "the inbox": ActivityScreen, "the Drive": DriveScreen, Agentes: AgentsScreen };

for (const [name, Tab] of Object.entries(TABS))
  test(`${name} opens on what the phone kept, and the server's answer changes no word of it`, async () => {
    const state = team();
    // As in the app, whose tabs are all there once it is open.
    const { client } = await show(
      <>
        <ChatsScreen />
        <ActivityScreen />
        <DriveScreen />
        <AgentsScreen />
      </>,
      { state },
    );
    await saved(client);
    await show(<Tab />, { state });
    const answered = words();
    await show(<Tab />, { kept: true, server: silent });
    expect(words()).toBe(answered);
  });

test("a kept notice opened before the server answers doesn't hold back what came since", async () => {
  const state = team();
  await saved((await show(<ActivityScreen />, { state })).client);
  state.notifications?.push(notification({ id: "n3", latest: { text: "The invoice is ready" } }));
  setSystemTime(new Date(Date.now() + 60 * 60_000));
  try {
    let asked = 0;
    await show(<ActivityScreen />, {
      state,
      kept: true,
      server: (api) => {
        const list = api.notifications.list.bind(api.notifications);
        // The launch's own read of the inbox, still on its way when the finger lands on a row.
        api.notifications.list = (...of) => (asked++ ? list(...of) : new Promise(() => {}));
      },
    });
    expect(asked).toBe(1);
    await press(/^João mentioned you/);
    await settle();
    expect(words()).toContain("The invoice is ready");
  } finally {
    setSystemTime();
  }
});

test("See more, pressed while the inbox is being read again, brings the next page and loses nothing of the first", async () => {
  const state = team();
  await saved((await show(<ActivityScreen />, { state, server: twoPages })).client);
  state.notifications?.push(notification({ id: "n3", latest: { text: "The invoice is ready" } }));
  setSystemTime(new Date(Date.now() + 60 * 60_000));
  try {
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await show(<ActivityScreen />, { state, kept: true, server: (api) => twoPages(api, held) });
    await press("See more");
    answer();
    await settle();
    expect(words()).toContain("The invoice is ready");
    expect(words()).toContain("From long ago");
  } finally {
    setSystemTime();
  }
});

test("See more, pressed once the inbox couldn't be read again, reads it first: nothing that came since is left out", async () => {
  const state = team();
  await saved((await show(<ActivityScreen />, { state, server: twoPages })).client);
  state.notifications?.push(notification({ id: "n3", latest: { text: "The invoice is ready" } }));
  setSystemTime(new Date(Date.now() + 60 * 60_000));
  try {
    let offline = true;
    await show(<ActivityScreen />, {
      state,
      kept: true,
      server: (api) => {
        twoPages(api);
        const list = api.notifications.list.bind(api.notifications);
        api.notifications.list = (...of) => (offline ? Promise.reject(new Error("offline")) : list(...of));
      },
    });
    await press("See more");
    await settle();
    expect(words()).not.toContain("From long ago");
    offline = false;
    await press("See more");
    await settle();
    expect(words()).toContain("The invoice is ready");
    expect(words()).toContain("From long ago");
  } finally {
    setSystemTime();
  }
});

test("the decided requests come whole from the server, never as the few of them the phone kept", async () => {
  const state = team();
  state.approvals?.push(approval({ id: "ended", agentId: ATLAS_ID, channelId: ENG_ID, status: "approved" }));
  const params = { filter: "requests" };
  await saved((await show(<ActivityScreen />, { state })).client);
  setSystemTime(new Date(Date.now() + 60 * 60_000));
  try {
    await show(<ActivityScreen />, { state, params, kept: true, server: silent });
    expect(words()).not.toContain("No request decided yet");
    const down = () => Promise.reject(new Error("offline"));
    await show(<ActivityScreen />, { state, params, kept: true, server: (api) => (api.approvals.list = down) });
    await press("Try again");
    await show(<ActivityScreen />, { state, params, kept: true });
    expect(words()).toContain("Merge");
  } finally {
    setSystemTime();
  }
});

test("a card about requests says one was decided only when it was, never because the phone kept no copy of it", async () => {
  const state = team();
  const asks = { agentId: ATLAS_ID, channelId: ENG_ID };
  state.approvals = [
    approval({ ...asks, id: "ended", status: "approved", title: "Send the order" }),
    // Too long to keep, and still waiting.
    approval({ ...asks, id: "long", title: "Merge the menu", params: { body: "x".repeat(13_000) } }),
  ];
  const week = (id: string) => ({
    kind: "team_week" as const,
    forUserId: "u-walter",
    from: "2026-10-07",
    to: "2026-10-14",
    timezone: "UTC",
    stats: { done: 0, stuck: 0, waiting: 0, spentNanoUsd: 0, budgetNanoUsd: 0 },
    worked: [],
    rows: [{ id: "r1", kind: "approvals" as const, agentId: ATLAS_ID, approvalIds: [id], since: "2026-10-14T10:00Z" }],
    proposalIds: [],
    done: {},
    dismissedAt: null,
  });
  const inChat = (id: string) =>
    ({ id: `m-${id}`, author: { type: "agent", id: ATLAS_ID }, meta: { actionCard: week(id) } }) as unknown as Message;
  function Cards({ id }: { id: string }) {
    useSavedTab(ORG_ID, "inbox");
    return (
      <>
        <OfferApprovals card={{ kind: "approvals", forUserId: "u-walter", approvalIds: [id], why: "" }} />
        <TeamWeek message={inChat(id)} />
      </>
    );
  }
  const { client } = await show(<ActivityScreen />, { state });
  client.setQueryData(keys.messages(ORG_ID, ENG_ID), [inChat("ended")]);
  await saved(client);

  await show(<Cards id="ended" />, { kept: true, server: silent });
  expect(document.querySelector('[aria-label="Decided"]')).toBeTruthy();
  expect(words()).toContain("Send the order");
  expect(words()).toContain("Applied");
  await show(<Cards id="long" />, { kept: true, server: silent });
  expect(words()).not.toMatch(/Decided|Applied/);
  await press("Open");
  expect(phone.opened).toEqual(["/approval/long"]);
});

test("signing out of a place, open or not, leaves none of its pages on the phone", async () => {
  const { client } = await show(<ActivityScreen />, { state: team() });
  client.setQueryData(["org", ORG_ID, "channel", ENG_ID, "messages"], []);
  await saved(client);
  const { chats, tabs } = snapshotStoreFor("test");
  const pages = () => [chats?.readNow(`${ORG_ID}/${ENG_ID}`), tabs?.readNow(`${ORG_ID}/inbox`)];
  expect(pages()).toEqual([expect.any(String), expect.any(String)]);
  await signOutOf("test");
  expect(savedSnapshotFor("test")).toBeNull();
  expect(pages()).toEqual([null, null]);
});
