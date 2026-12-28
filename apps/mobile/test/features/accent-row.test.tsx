import { expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { flickDown } from "../native";
import { asked, ORG_ID, press, settle, show, type, words } from "../render";

const { AccentRow } = await import("../../src/features/settings/AccentRow");

const HEX = "Hex code";
const open = async (...[change]: Parameters<typeof show>[1][]) => {
  const { state } = await show(<AccentRow editable />, change);
  await press(/^Accent color/);
  return { sent: () => asked(state, "orgs.setAccent") };
};

test("the workspace's color is saved once, the one shown when Use this color is pressed", async () => {
  const { sent } = await open();
  await type(HEX, "#cc3366");
  await type(HEX, "#3366cc");
  expect(sent()).toEqual([]);
  await press("Use this color");
  expect(sent()).toEqual([[ORG_ID, "#3366cc"]]);
});

test("the sheet closed any other way leaves the workspace's color as it was", async () => {
  const { sent } = await open();
  await type(HEX, "#cc3366");
  await act(async () => flickDown());
  await settle();
  expect(sent()).toEqual([]);
});

test("a color the server refuses says why", async () => {
  await open({
    server: (api) => {
      api.orgs.setAccent = async () => {
        throw new ApiError(403, "forbidden", "Refused");
      };
    },
  });
  await type(HEX, "#3366cc");
  await press("Use this color");
  expect(words()).toContain("You don't have permission");
});
