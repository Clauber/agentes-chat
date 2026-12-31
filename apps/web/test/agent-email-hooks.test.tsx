import { expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import {
  ApiProvider,
  keys,
  useAgentEmail,
  useAgentEmailActions,
  useAgentEmailMutations,
  useAgentEmailSettings,
  useAgentEmailThread,
  useWorkspaceEmail,
} from "@agenteschat/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createFakeApi, fakeAgentEmailOf, seedState } from "./fake-api";

const world = () => {
  const state = seedState();
  const api = createFakeApi(state);
  const fake = fakeAgentEmailOf.get(api);
  const orgId = state.me?.organizations[0]?.id ?? "";
  const agentId = state.agents[0]?.id ?? "";
  if (!fake) throw new Error("no fake");
  return { api, fake, orgId, agentId };
};

test("a server where agents have no email names none, and one that has it gives each an address", async () => {
  const { api, fake, orgId, agentId } = world();
  expect((await api.account.me())?.organizations[0]).not.toHaveProperty("agentMail");
  expect((await api.agents.list(orgId)).some((a) => a.email)).toBe(false);
  await expect(api.agentEmail?.list(orgId, agentId)).rejects.toMatchObject({ status: 404, code: "agent_mail.off" });
  fake.on();
  expect((await api.account.me())?.organizations[0]?.agentMail?.suffix).toBe("@acme.agents.example.com");
  expect((await api.agents.list(orgId))[0]?.email?.state).toBe("on");
  const made = await api.agents.create(orgId, { name: "Nina", handle: "nina", email: false });
  expect(made.email).toEqual({ address: "nina@acme.agents.example.com", state: "off" });
});

test("a switch changed in one place reads the same in the other", async () => {
  const { api, fake, orgId, agentId } = world();
  fake.on();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result } = renderHook(
    () => ({
      list: useAgentEmail(orgId, agentId, { filter: "held" }),
      thread: useAgentEmailThread(orgId, agentId, "quote"),
      settings: useAgentEmailSettings(orgId, agentId),
      workspace: useWorkspaceEmail(orgId),
      save: useAgentEmailMutations(orgId),
    }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={qc}>
          <ApiProvider client={api}>{children}</ApiProvider>
        </QueryClientProvider>
      ),
    },
  );
  const inWorkspace = () => result.current.workspace.data?.agents.find((a) => a.agentId === agentId)?.enabled;
  await waitFor(() => expect(inWorkspace()).toBe(true));
  expect(result.current.list.data?.pages[0]?.counts).toEqual({ waiting: 0, held: 0, unread: 0, all: 0 });
  // One agent's address is asked for every few seconds until it is ready; the whole workspace's list, far less often.
  const every = (key: readonly unknown[]) => {
    const query = qc.getQueryCache().find({ queryKey: key });
    const interval = query?.observers[0]?.options.refetchInterval;
    return typeof interval === "function" && query ? interval(query) : interval;
  };
  expect([every(keys.agentEmailSettings(orgId, agentId)), every(keys.workspaceEmail(orgId))]).toEqual([false, false]);
  // An open conversation takes in what arrives, as the list behind it does.
  expect(every(keys.agentEmailThread(orgId, agentId, "quote"))).toBe(
    every(keys.agentEmailList(orgId, agentId, "held", "")),
  );
  expect(every(keys.agentEmailThread(orgId, agentId, "quote"))).toBeGreaterThan(0);
  Object.assign(fake.settings.get(agentId) ?? {}, { state: "creating" });
  await act(() => qc.invalidateQueries({ queryKey: keys.email(orgId) }));
  await waitFor(() => expect(result.current.settings.data?.state).toBe("creating"));
  expect(every(keys.agentEmailSettings(orgId, agentId))).toBe(3_000);
  expect(every(keys.workspaceEmail(orgId))).toBe(30_000);

  await act(() => result.current.save.update.mutateAsync({ agentId, enabled: false }));
  await waitFor(() => expect(result.current.settings.data?.state).toBe("off"));
  await waitFor(() => expect(inWorkspace()).toBe(false));
  await act(() => result.current.save.updateWorkspace.mutateAsync({ agentIds: "all", enabled: true }));
  await waitFor(() => expect(result.current.settings.data?.state).toBe("on"));
});

test("a read of the inbox that began before a move to Spam doesn't bring the email back", async () => {
  const { api, fake, orgId, agentId } = world();
  fake.on();
  const about = { address: "lin@example.com", subject: "Hi", snippet: "Hello", at: "2026-01-05T10:31:00.000Z" };
  const quiet = { lastIsOurs: false, files: 0, state: null, reason: null, mine: false };
  fake.threads.set(agentId, [{ id: "th-1", name: "Lin", ...about, ...quiet }]);
  const from = { direction: "in" as const, fromName: "Lin", fromAddress: about.address, to: [], cc: [], at: about.at };
  const came = { ...from, id: "it-1", text: "Hello", state: "received" as const, reason: null, sentBy: null };
  fake.conversations.set("th-1", { id: "th-1", subject: "Hi", items: [{ ...came, attachments: [] }], more: false });
  const { list } = fake.client;
  let lands = () => {};
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { result, rerender } = renderHook(
    ({ filter }: { filter: "inbox" | "sent" }) => ({
      list: useAgentEmail(orgId, agentId, { filter }),
      act: useAgentEmailActions(orgId, agentId),
    }),
    {
      initialProps: { filter: "inbox" },
      wrapper: ({ children }) => (
        <QueryClientProvider client={qc}>
          <ApiProvider client={api}>{children}</ApiProvider>
        </QueryClientProvider>
      ),
    },
  );
  const inbox = () =>
    qc
      .getQueryData<ReturnType<typeof useAgentEmail>["data"]>(keys.agentEmailList(orgId, agentId, "inbox", ""))
      ?.pages.flatMap((page) => page.threads.map((t) => t.id));
  await waitFor(() => expect(inbox()).toEqual(["th-1"]));
  // It read the rows, and its answer is still on its way as the person goes to another folder.
  fake.client.list = async (...args) => {
    const page = await list(...args);
    if (args[2]?.filter === "inbox")
      await new Promise<void>((done) => {
        lands = done;
      });
    return page;
  };
  act(() => void result.current.list.refetch());
  await act(() => Promise.resolve());
  rerender({ filter: "sent" });
  await act(() => result.current.act.setSpam.mutateAsync({ id: "th-1", spam: true }));
  await act(async () => lands());
  expect(inbox()).toEqual([]);
});
