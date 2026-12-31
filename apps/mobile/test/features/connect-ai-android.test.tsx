import { expect, test } from "bun:test";
import type { AiAccounts } from "@agenteschat/client";
import { fakeAgentBrain, fakeMachinesOf } from "../../../web/test/fake-api";
import "../native";

// Before anything of the app loads: some of it asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { ATLAS_ID, on, seedState, show } = await import("../render");
const { ConnectAiPushed } = await import("../../src/features/ai/ConnectAi");
const { startConnectAi } = await import("../../src/features/ai/connect-flow");

/** A computer of mine that runs OpenCode. */
const MAC: AiAccounts["computers"][number] = {
  machineId: "machine_1",
  name: "MacBook",
  online: true,
  mine: true,
  canAdd: true,
  keys: true,
  brains: { claude_code: false, codex: false, opencode: true },
};

/** OpenCode's page of the flow, for the agent named or for any: the ways it offers as a choice, by name. */
async function choices(agentId?: string) {
  const state = seedState();
  for (const a of state.agents) a.ownerUserId = "u-walter";
  const s = startConnectAi(agentId ? { agentId } : { add: "1" });
  await show(<ConnectAiPushed page="plan" />, {
    state,
    params: { s, d: "2", choice: "zen" },
    server: (api) => {
      const fake = fakeMachinesOf.get(api);
      fake?.pair({ id: "machine_1", name: "MacBook" });
      fake?.setAiAccounts({ accounts: [], computers: [MAC] });
      api.agents.brain = async () =>
        fakeAgentBrain(ATLAS_ID, {
          options: [{ kind: "opencode", available: true, models: [], defaultModel: null }],
        });
    },
  });
  return on()
    .getAllByRole("radio")
    .map((row) => row.getAttribute("aria-label"));
}

test("OpenCode's two ways to start are one choice: a mark leads both, so their words line up", async () => {
  expect(await choices()).toEqual(["OpenCode's free models", "Add an OpenCode key"]);
  expect(await choices(ATLAS_ID)).toEqual(["OpenCode's free models", "An account just for Atlas"]);
});
