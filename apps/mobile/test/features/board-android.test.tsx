import { expect, test } from "bun:test";
import { fakeDashboardsOf } from "../../../web/test/fake-api";
import { ADA_ID, asked, controls, phone, press, seedState, show, words } from "../render";

await import("../native");
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { BoardScreen } = await import("../../src/features/dashboards/BoardScreen");

const open = async (canEdit: boolean) => {
  const state = seedState();
  await show(<BoardScreen id="sales" />, {
    state,
    server: (api) => {
      const boards = fakeDashboardsOf.get(api);
      boards?.addBoard({ id: "sales", title: "Sales", canEdit });
      boards?.addWidget("sales", {
        id: "today",
        title: "Sold today",
        agentId: ADA_ID,
        spec: { kind: "kpi", value: 12 } as never,
      });
    },
  });
  return state;
};

test("a card held on a board offers what is done to it, and a press opens it", async () => {
  const state = await open(true);
  await press("Sold today", { hold: 600 });
  expect(phone.opened).toEqual([]);
  expect(controls()).toEqual(["Show in color", "Edit widget", "Update now", "Organize", "Remove from dashboard"]);
  await press("Update now");
  expect(asked(state, "dashboards.refreshWidget").at(-1)?.[1]).toBe("today");
  await press("Sold today", { hold: 600 });
  await press("Remove from dashboard");
  await press("Remove");
  expect(words()).not.toContain("Sold today");
  await open(true);
  await press("Sold today");
  expect(phone.opened).toEqual(["/widget/today"]);
});

test("who may only look at a board changes how its cards are drawn here, and nothing else", async () => {
  await open(false);
  await press("Sold today", { hold: 600 });
  expect(controls()).toEqual(["Show in color"]);
  await press("Show in color");
  await press("Sold today", { hold: 600 });
  expect(controls()).toEqual(["Use neutral style"]);
});
