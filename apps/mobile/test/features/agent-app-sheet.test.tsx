import { expect, test } from "bun:test";
import { type ApiClient, ApiError } from "@agenteschat/client";
import { createFakeApi } from "../../../web/test/fake-api";
import { giveAdaApps } from "../../../web/test/fakes/agent-apps";
import { ADA_ID, asked, controls, meWithRole, press, seedState, settle, show, words } from "../render";

const { AgentProfileScreen } = await import("../../src/features/agents/AgentProfileScreen");
const { AlwaysApproved } = await import("../../src/features/agents/AlwaysApproved");
const { AccessView } = await import("../../src/features/agents/views/AccessView");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");

/** Ada with Slack (three actions that ask, sending already approved for good) and Linear, which asks nothing. */
async function withApps(over: { state?: ReturnType<typeof seedState>; server?: (api: ApiClient) => void } = {}) {
  const state = over.state ?? seedState();
  const made = createFakeApi(state);
  await giveAdaApps(made, "normal");
  const server = (api: ApiClient) => {
    const { access, customConnectors, connectors } = made;
    Object.assign(api, { access, customConnectors, connectors });
    over.server?.(api);
  };
  return { state, server };
}
const page = <AgentProfileScreen id={ADA_ID} />;
const rowOf = (app: string) => controls().find((c) => c.startsWith(`${app}, `));
const tools = async (state: ReturnType<typeof seedState>) => state.approvalRules?.[ADA_ID]?.map((r) => r.tool);

test("an app's row says what asks, and its sheet has a switch for each action that does", async () => {
  const { state, server } = await withApps();
  await show(page, { state, server });
  expect(rowOf("Slack")).toBe("Slack, Asks before 2 actions, Read and write");
  expect(rowOf("Linear")).toBe("Linear, Read and write");
  await press(/^Slack/);
  expect(controls()).toEqual([
    "Close",
    "Access, Read and write",
    "About Always approve",
    "Send message",
    "Archive channel",
    "Delete message",
  ]);
  await press("Archive channel");
  await settle();
  expect(asked(state, "approvals.addRule").at(-1)?.[2]).toEqual({ connectionId: "srv-slack", tool: "archive_channel" });
  expect(await tools(state)).toEqual(["send_message", "archive_channel"]);
  // Off again, it asks as before.
  await press("Send message");
  await settle();
  expect(await tools(state)).toEqual(["archive_channel"]);
  await press("Close");
  expect(rowOf("Slack")).toBe("Slack, Asks before 2 actions, Read and write");
});

test("while one switch saves all of them wait, and a refusal puts it back and says why", async () => {
  let letGo = () => {};
  const { state, server } = await withApps({
    server: (api) => {
      api.approvals.addRule = async () => {
        await new Promise<void>((go) => (letGo = go));
        throw new ApiError(400, "rule.refused", "This one always asks.");
      };
    },
  });
  await show(page, { state, server });
  await press(/^Slack/);
  await press("Archive channel");
  expect(controls().slice(3)).toEqual(["Send message (off)", "Archive channel (off)", "Delete message (off)"]);
  letGo();
  await settle();
  expect(controls().slice(3)).toEqual(["Send message", "Archive channel", "Delete message"]);
  expect(words()).toContain("This one always asks.");
});

test("a refusal that comes once the sheet is gone is still said", async () => {
  let letGo = () => {};
  const { state, server } = await withApps({
    server: (api) => {
      api.approvals.addRule = async () => {
        await new Promise<void>((go) => (letGo = go));
        throw new ApiError(400, "rule.refused", "This one always asks.");
      };
    },
  });
  await show(page, { state, server });
  await press(/^Slack/);
  await press("Archive channel");
  await press("Close");
  letGo();
  await settle();
  expect(words()).toContain("This one always asks.");
});

test("rules that didn't load draw no switch and nothing is said to ask", async () => {
  const { state, server } = await withApps({
    server: (api) => {
      api.approvals.rules = async () => {
        throw new ApiError(500, "internal", "Down");
      };
    },
  });
  await show(page, { state, server });
  expect(rowOf("Slack")).toBe("Slack, Read and write");
  await press(/^Slack/);
  expect(controls()).toEqual(["Close", "Access, Read and write", "About Always approve", "Try again"]);
});

test("an agent that always asks has the actions named with no switch, and a rule kept can be taken back", async () => {
  const state = seedState();
  Object.assign(state.agents.find((a) => a.id === ADA_ID) ?? {}, { approvalsLevel: "always" });
  const { server } = await withApps({ state });
  await show(page, { state, server });
  expect(rowOf("Slack")).toBe("Slack, Asks before 3 actions, Read and write");
  await press(/^Slack/);
  expect(controls().slice(3)).toEqual([
    "Send message, Asks for approval",
    "Archive channel, Asks for approval (off)",
    "Delete message, Asks for approval (off)",
  ]);
});

test("who decides nothing of an agent reads the sheet", async () => {
  const state = seedState();
  meWithRole(state, ["post", "dm_agents"]);
  Object.assign(state.agents.find((a) => a.id === ADA_ID) ?? {}, { ownerUserId: "u-joao", canManage: false });
  const { server } = await withApps({ state });
  await show(page, { state, server });
  await press(/^Slack/);
  expect(controls().slice(1)).toEqual([
    "Access, Read and write (off)",
    "About Always approve",
    "Send message, Always approved (off)",
    "Archive channel, Asks for approval (off)",
    "Delete message, Asks for approval (off)",
  ]);
});

test("what an agent runs in an app they use is in its sheet alone, and what is left of one they stopped using is listed", async () => {
  const { state, server } = await withApps();
  await show(
    <SheetHostProvider>
      <AccessView id={ADA_ID} />
    </SheetHostProvider>,
    { state, server },
  );
  expect(words()).not.toContain("Always approved");
  await press(/^Slack/);
  await press(/^Access, /);
  await press("No access");
  await settle();
  await press("Close");
  expect(words()).toContain("Always approved");
});

test("nothing an app's sheet holds shows in the list while the apps are still coming", async () => {
  let letGo = () => {};
  const { state, server } = await withApps({
    server: (api) => {
      const { get } = api.access;
      api.access = {
        ...api.access,
        get: async (...args) => {
          await new Promise<void>((go) => (letGo = go));
          return get(...args);
        },
      };
    },
  });
  await show(<AlwaysApproved agentId={ADA_ID} name="Ada" mayRemove />, { state, server });
  expect(await tools(state)).toEqual(["send_message"]);
  expect(words()).not.toContain("Always approved");
  letGo();
  await settle();
  expect(words()).not.toContain("Always approved");
});
