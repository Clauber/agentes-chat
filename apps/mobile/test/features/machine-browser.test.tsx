import { expect, test } from "bun:test";
import { ApiError, BROWSER_TOOL_SCOPE, type BrowserHandoff } from "@agenteschat/client";
import { fakeBrowserOf, fakeMachinesOf } from "../../../web/test/fake-api";
import { ADA_ID, ATLAS_ID, controls, pressable, seedState, show, words } from "../render";

const { MachineBrowserScreen } = await import("../../src/features/settings/MachineScreen");

const down = new ApiError(500, "internal", "Down");
const refused = new ApiError(403, "forbidden", "Refused");
const asks = {
  id: "ask-1",
  agentId: ADA_ID,
  machineId: "m1",
  kind: "ask",
  instructions: "Sign in to the bank",
  status: "pending",
} as BrowserHandoff;

/** The browser's page of a computer Ada and Atlas work on; `reads` answer in place of the server's. */
async function open(reads: { atlasUse?: Error; atlasScopes?: Error; adaAsks?: boolean }) {
  const state = seedState();
  state.scopes[ADA_ID] = [{ connectionId: null, scope: BROWSER_TOOL_SCOPE }];
  await show(<MachineBrowserScreen machineId="m1" />, {
    state,
    server: (api) => {
      fakeMachinesOf.get(api)?.pair({
        id: "m1",
        name: "Studio",
        agents: [
          { id: ADA_ID, name: "Ada" },
          { id: ATLAS_ID, name: "Atlas" },
        ],
        access: { folders: [], tools: { claude: true, codex: false, commands: true, browser: true } },
        browser: { available: true },
        canManage: true,
      } as never);
      if (reads.adaAsks) fakeBrowserOf.get(api)?.handoffs.set(asks.id, asks);
      const { agentHandoff } = api.browser;
      const { get } = api.scopes;
      api.browser.agentHandoff = async (org, id, ...rest) => {
        if (id === ATLAS_ID && reads.atlasUse) throw reads.atlasUse;
        return agentHandoff(org, id, ...rest);
      };
      api.scopes.get = async (org, id) => {
        if (id === ATLAS_ID && reads.atlasScopes) throw reads.atlasScopes;
        return get(org, id);
      };
    },
  });
}

test("one agent's read that fails hides nobody the others brought, and is asked again", async () => {
  await open({ atlasUse: down, atlasScopes: down, adaAsks: true });
  expect(words()).toContain("Sign in to the bank");
  expect(words()).toContain("Any site");
  expect(controls().filter((name) => name === "Try again")).toHaveLength(2);
});

test("an agent this person may not see is no failure, and nobody is said to be there only when all answered", async () => {
  await open({ atlasUse: refused, adaAsks: true });
  expect(words()).toContain("Sign in to the bank");
  expect(pressable("Try again")).toBeNull();
  await open({ atlasUse: refused });
  expect(words()).not.toContain("In use now");
  await open({});
  expect(words()).toContain("In use now");
});
