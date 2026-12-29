import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { ApiError, type Widget, type WidgetUpdate } from "@agenteschat/client";
import { fakeDashboardsOf } from "../../../web/test/fake-api";
import {
  ADA_ID,
  asked,
  controls,
  type FakeState,
  field,
  phone,
  press,
  pressAction,
  pressable,
  seedState,
  settle,
  show,
  type,
  words,
} from "../render";

const { WidgetScreen } = await import("../../src/features/dashboards/WidgetScreen");

const NOW = new Date(2026, 10, 18, 12);
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000).toISOString();

beforeEach(() => setSystemTime(NOW));
afterEach(() => setSystemTime());

type Boards = NonNullable<ReturnType<typeof fakeDashboardsOf.get>>;

/** Today's revenue, on Sales: Ada redoes it every hour and warns when it drops. */
async function open({
  over = {},
  canEdit = true,
  history,
  boards: more,
}: {
  over?: Partial<Widget>;
  canEdit?: boolean;
  history?: WidgetUpdate[];
  boards?: (boards: Boards) => void;
} = {}): Promise<FakeState> {
  const state = seedState();
  await show(<WidgetScreen id="today" />, {
    state,
    server: (api) => {
      const boards = fakeDashboardsOf.get(api);
      if (!boards) return;
      boards.addBoard({ id: "sales", title: "Sales", canEdit });
      boards.addWidget("sales", {
        id: "today",
        title: "Revenue today",
        agentId: ADA_ID,
        spec: { kind: "kpi", value: 12 } as never,
        schedule: "hour",
        refreshedAt: minutes(-10),
        nextRunAt: minutes(50),
        routineId: "r1",
        ...over,
      });
      if (history) boards.history.set("today", history);
      more?.(boards);
    },
  });
  return state;
}

test("the page says when its numbers came and when they come again, and only the first once that hour went by", async () => {
  await open();
  expect(words()).toMatch(/Updated 10 min ago, again today 12:50\sPM/);
  await open({ over: { nextRunAt: minutes(-1) } });
  expect(words()).toContain("Updated 10 min ago");
  expect(words()).not.toContain("again");
});

test("how often it updates is picked at the finger, and what the server refuses is said and left as it was", async () => {
  const state = await open();
  await press("Every hour");
  await press("Every day at 8:00");
  expect(asked(state, "dashboards.updateWidget").at(-1)?.slice(1)).toEqual(["today", { schedule: "day" }]);
  expect(controls()).toContain("Every day at 8:00");
  await open({
    boards: (b) => {
      b.client.updateWidget = async () => {
        throw new ApiError(500, "internal", "Down");
      };
    },
  });
  await press("Every hour");
  await press("Every day at 8:00");
  expect(words()).toContain("Something went wrong");
  expect(controls()).toContain("Every hour");
});

test("an alert is written in its tray, and one turned off keeps its words", async () => {
  const state = await open();
  await press("No alerts");
  await type("Alert if", "it drops 10%");
  await press("Save");
  const alert = () => asked(state, "dashboards.updateWidget").at(-1)?.at(-1);
  expect(alert()).toEqual({ alert: { enabled: true, condition: "it drops 10%" } });
  await press(/^Alert if it drops 10%/);
  await press("Turn off");
  expect(alert()).toEqual({ alert: { enabled: false, condition: "it drops 10%" } });
  await press("No alerts");
  expect(field("Alert if").value).toBe("it drops 10%");
});

test("a change is asked of its agent from the glass, which says who redoes it", async () => {
  const state = await open();
  await press("Ask Ada for a change");
  await type("Ask Ada for a change", "In euros");
  await press("Send");
  expect(asked(state, "dashboards.askWidgetChange").at(-1)?.slice(1)).toEqual(["today", "In euros"]);
  expect(words()).toContain("Ada is redoing the widget.");
  expect(controls()).not.toContain("Open");
});

test("taking it out asks first and leaves the page at once, and one the server keeps is said", async () => {
  const state = await open();
  await press("More");
  await press("Remove from dashboard");
  expect(asked(state, "dashboards.removeWidget")).toEqual([]);
  await press("Remove");
  expect(phone.back).toBe(1);
  expect(asked(state, "dashboards.removeWidget").at(-1)?.at(-1)).toBe("today");
  expect(words()).toContain("Ada's routine stopped");
  await open({
    boards: (b) => {
      b.client.removeWidget = async () => {
        throw new ApiError(500, "internal", "Down");
      };
    },
  });
  await press("More");
  await press("Remove from dashboard");
  await press("Remove");
  expect(words()).toContain("Something went wrong");
});

test("who may only look sees how it updates and what it warns about, with nothing to change", async () => {
  await open({ canEdit: false, over: { alert: { enabled: true, condition: "it drops 10%" } } });
  expect(words()).toContain("Alert if it drops 10%");
  expect(words()).toContain("Every hour");
  for (const name of ["Every hour", "Alert if it drops 10%", "Update now", "Ask Ada for a change"])
    expect(controls().filter((c) => c.startsWith(name))).toEqual([]);
  await press("More");
  expect(controls()).toEqual(["Open the routine"]);
});

test("one its agent may not redo says what it would be let to use before it is allowed", async () => {
  const state = await open({
    over: {
      status: "failed",
      failure: {
        code: "agent_reported",
        detail: "I need to read the orders.",
        allow: [{ key: "shop:orders", app: "Shop", tool: "list_orders", reads: true, target: null }],
      } as never,
    },
  });
  await pressAction("I need to read the orders.", "Allow");
  expect(words()).toContain("“list_orders” in Shop");
  expect(asked(state, "dashboards.allowWidget")).toEqual([]);
  await press("Allow");
  expect(asked(state, "dashboards.allowWidget").at(-1)?.at(-1)).toEqual(["shop:orders"]);
});

test("an update with more to say than its row shows is read whole, and a failed one says why", async () => {
  const summary = `Forty orders came in since noon. ${"The fair brought most of them. ".repeat(6)}Two are late.`;
  await open({
    history: [
      {
        id: "u2",
        at: minutes(-10),
        status: "ok",
        summary,
        alert: null,
        failureCode: null,
        change: null,
        costUsd: null,
      },
      {
        id: "u1",
        at: minutes(-70),
        status: "failed",
        summary: "",
        alert: null,
        failureCode: "timeout",
        change: null,
        costUsd: null,
      },
    ],
  });
  expect(words()).toContain("The update took too long.");
  expect(pressable(/The update took too long/)).toBeNull();
  await press(/Forty orders came in/);
  await settle();
  expect(words()).toContain("Two are late.");
});
