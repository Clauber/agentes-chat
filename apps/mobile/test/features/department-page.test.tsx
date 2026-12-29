import { expect, test } from "bun:test";
import { type AgentGroup, ApiError } from "@agenteschat/client";
import { ADA_ID, asked, controls, ORG_ID, press, seedState, show, type, words } from "../render";

const { SectorScreen } = await import("../../src/features/team/SectorScreen");

test("a department is renamed where its name is pressed: refused, the words wait to be sent again", async () => {
  const state = seedState();
  state.agentGroups = [
    { id: "g1", name: "Support", agentIds: [ADA_ID], position: 0, leadUserId: null, backupUserId: null },
  ] as unknown as AgentGroup[];
  let refuse = true;
  await show(<SectorScreen id="g1" />, {
    state,
    server: (api) => {
      const { update } = api.agentGroups;
      api.agentGroups.update = async (...args) => {
        if (refuse) throw new ApiError(500, "internal", "");
        return update(...args);
      };
    },
  });
  await press("Name, Support");
  await type("Name", "Customer care");
  await press("Save");
  expect(controls()).toContain("Save");
  refuse = false;
  await press("Save");
  expect(asked(state, "agentGroups.update").at(-1)).toEqual([ORG_ID, "g1", { name: "Customer care" }]);
  expect(controls()).toContain("Name, Customer care");
  expect(words()).toContain("Customer care");
});
