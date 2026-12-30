import { expect, test } from "bun:test";
import { type ApiClient, ApiError } from "@agenteschat/client";
import { createFakeApi } from "../../../web/test/fake-api";
import { giveAdaApps } from "../../../web/test/fakes/agent-apps";
import { ADA_ID, asked, controls, meWithRole, press, seedState, settle, show, until, words } from "../render";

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
    "About Does without asking",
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

test("a switch says what it did, and Undo takes it back once the sheet is gone", async () => {
  const { state, server } = await withApps();
  await show(page, { state, server });
  for (const [action, said, after] of [
    ["Archive channel", "Ada won't ask for this again.", ["send_message", "archive_channel"]],
    ["Send message", "Ada will ask for this again.", []],
  ] as const) {
    await press(/^Slack/);
    await press(action);
    await settle();
    // The last toast leaves before the next one shows.
    await until(() => expect(words()).toContain(said));
    expect(words()).toMatch(new RegExp(`${said}\\W*${action}`));
    expect(await tools(state)).toEqual([...after]);
    await press("Close");
    await press("Undo");
    await settle();
    expect(await tools(state)).toEqual(["send_message"]);
  }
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
  expect(controls()).toEqual(["Close", "Access, Read and write", "About Does without asking", "Try again"]);
});

test("an agent that always asks has the actions named with no switch, and an × takes a kept rule back", async () => {
  const state = seedState();
  Object.assign(state.agents.find((a) => a.id === ADA_ID) ?? {}, { approvalsLevel: "always" });
  const { server } = await withApps({ state });
  await show(page, { state, server });
  expect(rowOf("Slack")).toBe("Slack, Asks before 3 actions, Read and write");
  await press(/^Slack/);
  expect(words()).toContain("Asks for approval");
  expect(words()).not.toContain("Does without asking");
  expect(controls().slice(2)).toEqual([
    'Send message, Runs without asking at "Only what is risky"',
    "Ask again: Send message",
    "Archive channel (off)",
    "Delete message (off)",
  ]);
  await press("Ask again: Send message");
  await settle();
  expect(await tools(state)).toEqual([]);
  expect(words()).not.toContain("Runs without asking");
  await press("Close");
  await press("Undo");
  await settle();
  expect(await tools(state)).toEqual(["send_message"]);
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
    "About Does without asking",
    "Send message (off)",
    "Archive channel (off)",
    "Delete message (off)",
  ]);
  const said = words();
  const at = (word: string) => said.indexOf(word);
  expect(at("Does without asking")).toBeLessThan(at("Send message"));
  expect(at("Send message")).toBeLessThan(at("Asks for approval"));
  expect(at("Asks for approval")).toBeLessThan(at("Archive channel"));
});

test("what an agent runs in an app they use is in its sheet alone, and what is left of one they stopped using is listed", async () => {
  const { state, server } = await withApps();
  await show(
    <SheetHostProvider>
      <AccessView id={ADA_ID} />
    </SheetHostProvider>,
    { state, server },
  );
  expect(words()).not.toContain("Does without asking");
  await press(/^Slack/);
  await press(/^Access, /);
  await press("No access");
  await settle();
  await press("Close");
  expect(words()).toContain("Does without asking");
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
  expect(words()).not.toContain("Does without asking");
  letGo();
  await settle();
  expect(words()).not.toContain("Does without asking");
});
