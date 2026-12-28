import { expect, test } from "bun:test";
import type { ReactElement } from "react";
import { fakeDashboardsOf } from "../../../web/test/fake-api";
import { ADA_ID, ATLAS_ID, asked, controls, phone, press, seedState, settle, show, type, words } from "../render";

const { NewWidgetScreen } = await import("../../src/features/dashboards/NewWidgetScreen");
const { PinScreen } = await import("../../src/features/dashboards/PinScreen");
const { setPinDraft } = await import("../../src/features/dashboards/logic");

async function open(ui: ReactElement) {
  const state = seedState();
  await show(ui, {
    state,
    server: (api) => {
      const boards = fakeDashboardsOf.get(api);
      boards?.addBoard({ id: "sales", title: "Sales" });
      boards?.addBoard({ id: "theirs", title: "Finance", canEdit: false });
    },
  });
  return state;
}

test("a widget is tested with real data by the agent picked, then added to the board picked", async () => {
  const state = await open(<NewWidgetScreen dashboardId="home" />);
  await type("What do you want to follow?", "Orders today");
  await press(/^Who looks after it/);
  await press("Atlas");
  await press("Test with real data");
  expect(asked(state, "dashboards.testWidget").at(-1)?.at(-1)).toMatchObject({
    agentId: ATLAS_ID,
    prompt: "Orders today",
    schedule: "hour",
  });
  await settle(4);
  await press(/^Add to, My Home/);
  expect(controls()).not.toContain("Finance");
  await press("Sales");
  await press(/^Updates/);
  await press("Every day at 8:00");
  await press("Add to Sales");
  expect(asked(state, "dashboards.confirmWidget").at(-1)?.at(-1)).toMatchObject({
    dashboardId: "sales",
    schedule: "day",
  });
  expect(phone.opened).toEqual(["/board/sales"]);
});

test("a chart is pinned as it came, unless one says how often its agent redoes it", async () => {
  const chart = (title: string) => JSON.stringify({ type: "number", title, value: 3 });
  setPinDraft({ messageId: "m1", agentId: ADA_ID, blocks: [chart("Orders"), chart("Refunds")] });
  const state = await open(<PinScreen />);
  expect(words()).toContain("Stays as it is, no routine");
  await press(/^Which chart/);
  await press("Refunds");
  await press(/^Updates/);
  await press("Every hour");
  expect(words()).toContain("Ada redoes it every hour with a routine");
  await press("Pin");
  expect(asked(state, "dashboards.pinWidget").at(-1)?.at(-1)).toMatchObject({
    messageId: "m1",
    block: chart("Refunds"),
    schedule: "hour",
  });
});
