import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup } from "@testing-library/react";
import { STALE_MS } from "@/app/query-client";
import { ATLAS_ID, GENERAL_ID, ORG_ID } from "./fake-api";
import { renderApp, settle } from "./render";
import { watchedApi } from "./watched-api";

/*
 * What opening a page asks the server for, and in what order: the conversation's messages before anything a person
 * doesn't wait for, and each of the workspace's lists once.
 */

afterEach(cleanup);

const watched = () => watchedApi(["chat.messages", "orgs.boot"]);

/** What shows beside a conversation, never what a person opened it to read. */
const BESIDE = ["threads.inChannel", "agents.consultations", "chat.followUps", "artifacts.page"];
/** The reads of a workspace as it opens, `me` and what the server is aside. */
const ofWorkspace = (asked: string[]) => asked.filter((c) => !/^(account|system|auth)\./.test(c));

test("a channel opened by its address asks for its messages first, and for what shows beside them once they answer", async () => {
  const { api, asked, answer } = watched();
  await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api });
  expect(ofWorkspace(asked)[0]).toBe("chat.messages");
  expect(asked).toContain("orgs.boot");
  // The page is up and its own hooks have mounted: still nothing goes ahead of the messages.
  answer("orgs.boot");
  await settle(6);
  expect(asked.filter((c) => BESIDE.includes(c))).toEqual([]);
  answer("chat.messages");
  await settle(6);
  expect(BESIDE.filter((c) => !asked.includes(c))).toEqual([]);
});

test("a conversation kept from before shows at once, and what is beside it isn't held for the new read", async () => {
  const { api, asked, answer } = watched();
  answer("orgs.boot");
  const { services, router } = await renderApp(`/org/${ORG_ID}/home`, { api });
  services.queryClient.setQueryData(["org", ORG_ID, "channel", GENERAL_ID, "messages"], [], { updatedAt: 1 });
  const from = asked.length;
  await act(() =>
    router.navigate({ to: "/org/$orgId/c/$channelId", params: { orgId: ORG_ID, channelId: GENERAL_ID } }),
  );
  await settle(6);
  const opening = asked.slice(from);
  expect(opening).toContain("chat.messages");
  expect(BESIDE.filter((c) => !opening.includes(c))).toEqual([]);
});

test("a DM opened by its address asks for its messages as soon as it is known, before the names it waits to draw", async () => {
  const { api, asked, answer } = watched();
  await renderApp(`/org/${ORG_ID}/dm/agent/${ATLAS_ID}`, { api });
  await settle(6);
  expect(asked).toContain("dms.open");
  expect(asked).toContain("chat.messages");
  expect(asked.filter((c) => BESIDE.includes(c))).toEqual([]);
  answer("chat.messages");
  answer("orgs.boot");
  await settle(6);
  expect(BESIDE.filter((c) => !asked.includes(c))).toEqual([]);
});

/** The reads of the lists the first-screen read brings. */
const LISTS = [
  "chat.channels",
  "dms.list",
  "agents.list",
  "agents.former",
  "orgs.members",
  "roles.list",
  "agents.statuses",
  "working.list",
  "approvals.list",
  "notifications.count",
  "reads.unreadThreads",
  "machines.outages",
  "orgs.sidebarView",
];

test("the workspace's lists come in the first-screen read alone, on a channel, Home and a thread's link", async () => {
  for (const place of [`c/${GENERAL_ID}`, "home", "threads/t-1"]) {
    const { api, asked, answer } = watched();
    const { services } = await renderApp(`/org/${ORG_ID}/${place}`, { api });
    // The app's own (`createQueryClient`), which the tests' defaults leave out.
    services.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: STALE_MS } });
    answer("chat.messages");
    await settle(4);
    answer("orgs.boot");
    await settle(8);
    const lists = asked.filter((c) => c === "orgs.boot" || LISTS.includes(c));
    expect({ place, lists }).toEqual({ place, lists: ["orgs.boot"] });
    cleanup();
  }
});
