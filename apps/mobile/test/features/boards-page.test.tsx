import { expect, test } from "bun:test";
import { ApiError, type Dashboard } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { fakeDashboardsOf, LODI_ID, withRightHand } from "../../../web/test/fake-api";
import type { FakeDashboards } from "../../../web/test/fakes/dashboards";
import { busy, gesturesOf, given, pans, styleOf } from "../native";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  type FakeState,
  on,
  phone,
  press,
  pressAction,
  seedState,
  settle,
  show,
  type,
  words,
} from "../render";

const { BoardScreen } = await import("../../src/features/dashboards/BoardScreen");
const { OrganizeScreen } = await import("../../src/features/dashboards/OrganizeScreen");
const { HomeWidgets } = await import("../../src/features/chats/HomeWidgets");

const board = (id: string, title: string, over: Partial<Dashboard> = {}) => ({ id, title, ...over });
const number = (value: number) => ({ kind: "kpi", value }) as never;

/** Sales, which everyone sees and Ada keeps, and Support, mine alone, which two agents do. */
const seeded = (boards: FakeDashboards) => {
  boards.addBoard(board("sales", "Sales", { audience: "workspace", about: "What we sold today" }));
  boards.addWidget("sales", { id: "today", title: "Sold today", agentId: ADA_ID, spec: number(12) });
  boards.addWidget("sales", { id: "month", title: "This month", agentId: ADA_ID, spec: number(310) });
  boards.addBoard(board("support", "Support"));
  boards.addWidget("support", { id: "tickets", title: "Tickets", agentId: ADA_ID, spec: number(4) });
  boards.addWidget("support", { id: "wait", title: "Wait", agentId: ATLAS_ID, spec: number(9) });
};

async function open(
  ui = <BoardScreen />,
  { state = withRightHand(seedState()), fill = seeded }: { state?: FakeState; fill?: (b: FakeDashboards) => void } = {},
) {
  await show(ui, {
    state,
    server: (api) => {
      const boards = fakeDashboardsOf.get(api);
      if (boards) fill(boards);
    },
  });
  return state;
}

test("a press on the board's name goes to another one, and that one is where the page opens next", async () => {
  await open();
  await press(/^My Home/);
  expect(controls()).toEqual(expect.arrayContaining(["Sales", "Support", "New dashboard"]));
  await press("Support");
  expect(words()).toContain("Tickets");
  expect(words()).not.toContain("Sold today");
  await open();
  expect(controls()).toContain("Support, Switch dashboard");
  expect(words()).toContain("Tickets");
});

test("a new board is named and stands in this one's place, seen by nobody else", async () => {
  const state = await open(<BoardScreen id="sales" />);
  await press(/^Sales/);
  await press("New dashboard");
  await type("New dashboard", "The stand at the fair");
  await press("Create");
  expect(asked(state, "dashboards.create").at(-1)?.at(-1)).toMatchObject({
    title: "The stand at the fair",
    audience: "private",
  });
  expect(controls()).toContain("The stand at the fair, Switch dashboard");
  expect(controls()).not.toContain("Create");
});

test("a changed name asks before it is dropped, and once saved the page says it", async () => {
  const state = await open(<BoardScreen id="sales" />);
  await press("More");
  await press("Rename");
  await type("Name", "The week's sales");
  await press("Close");
  expect(controls()).toContain("Discard");
  await press("Cancel");
  await press("Save");
  expect(asked(state, "dashboards.update")).toEqual([
    [expect.any(String), "sales", { title: "The week's sales", about: "What we sold today" }],
  ]);
  expect(controls()).toContain("The week's sales, Switch dashboard");
  expect(controls()).not.toContain("Save");
});

test("who sees a board is chosen by level, and saying it is what closes the tray", async () => {
  const state = await open(<BoardScreen id="support" />);
  await press("More");
  await press(/^Share/);
  await press(/^Everyone in the workspace/);
  await press("View");
  await press("Save");
  expect(asked(state, "dashboards.share").at(-1)?.at(-1)).toMatchObject({ audience: "workspace", editPolicy: "owner" });
  expect(words()).toContain("The whole workspace sees “Support” now");
  expect(controls()).not.toContain("Save");
});

test("a deleted board gives way to the next one, and comes back when the server keeps it", async () => {
  const state = withRightHand(seedState());
  let keeps = true;
  await show(<BoardScreen id="sales" />, {
    state,
    server: (api) => {
      const boards = fakeDashboardsOf.get(api);
      if (!boards) return;
      seeded(boards);
      const { remove } = boards.client;
      api.dashboards.remove = async (...args) => {
        if (keeps) throw new ApiError(503, "server.unavailable", "Try again later");
        return remove(...args);
      };
    },
  });
  const deletes = async () => {
    await press("More");
    await press("Delete dashboard");
    await press("Delete");
  };
  await deletes();
  expect(controls()).toContain("Sales, Switch dashboard");
  keeps = false;
  await deletes();
  expect(asked(state, "dashboards.remove").map((args) => args.at(-1))).toEqual(["sales"]);
  expect(controls()).toContain("My Home, Switch dashboard");
  expect(phone.opened).toEqual([]);
});

test("the numbers are asked about to the agent who keeps them all, else to the right hand", async () => {
  const state = await open(<BoardScreen id="sales" />);
  await press("Ask about the numbers");
  await type("Ask about the numbers", "Why so low on Monday?");
  await press("Send");
  const about = (n: number) => {
    const [, , sent] = asked(state, "chat.post")[n] ?? [];
    return (sent as { body?: string } | undefined)?.body;
  };
  expect(about(0)).toBe("About the dashboard “Sales”: Why so low on Monday?");
  expect(asked(state, "dms.open").at(-1)?.at(-1)).toMatchObject({ agentId: ADA_ID });
  await open(<BoardScreen id="support" />, { state });
  await press("Ask about the numbers");
  await type("Ask about the numbers", "Who waited the most?");
  await press("Send");
  expect(about(1)).toBe("About the dashboard “Support”: Who waited the most?");
  expect(asked(state, "dms.open").at(-1)?.at(-1)).toMatchObject({ agentId: LODI_ID });
});

test("an empty board says how to begin, and has no numbers to ask about", async () => {
  await open(<BoardScreen id="new" />, { fill: (boards) => boards.addBoard(board("new", "Fair")) });
  expect(words()).toContain("See what matters on one board");
  expect(controls()).not.toContain("Ask about the numbers");
  await press("Add widget");
  expect(phone.opened).toEqual(["/widget-new?dashboardId=new"]);
});

test.each([
  ["Publish", "publish", "“Sales” is published"],
  ["Keep only for me", "keep", "Only you see “Sales”"],
])("an agent's ask to show its board is answered over it: %s", async (answer, decision, said) => {
  const asks = { audience: "workspace", roleIds: [], agentId: ADA_ID, why: "The team asks me daily", canDecide: true };
  const state = await open(<BoardScreen id="sales" />, {
    fill: (boards) => {
      seeded(boards);
      const sales = boards.boards.find((b) => b.id === "sales");
      if (sales) Object.assign(sales, { audience: "private", proposal: { ...asks, at: new Date().toISOString() } });
    },
  });
  expect(words()).toContain("Publish this dashboard to the whole workspace?");
  expect(words()).toContain("The team asks me daily");
  await press(answer);
  expect(asked(state, "dashboards.decideProposal").at(-1)?.at(-1)).toBe(decision);
  expect(words()).toContain(said);
  expect(words()).not.toContain("Publish this dashboard to the whole workspace?");
});

test("a board that isn't there anymore says so, and its name still goes to the others", async () => {
  await open(<BoardScreen id="old" />);
  expect(words()).toContain("This dashboard doesn't exist, or you can't see it.");
  await press(/Switch dashboard$/);
  await press("Sales");
  expect(words()).toContain("Sold today");
});

test("a workspace being deleted shows its boards and takes no change to them", async () => {
  const state = withRightHand(seedState());
  Object.assign(state.me?.organizations[0] ?? {}, { deletion: { dueAt: null, requestedAt: null, requestedBy: null } });
  await open(<BoardScreen id="sales" />, { state });
  expect(words()).toContain("Sold today");
  expect(controls()).not.toContain("Add widget");
  expect(controls()).not.toContain("Ask about the numbers");
  await press("More");
  for (const change of ["Organize", /^Share/, "Rename", "Delete dashboard"])
    expect(controls().filter((name) => (typeof change === "string" ? name === change : change.test(name)))).toEqual([]);
  await open(<HomeWidgets collapsed={false} onToggle={() => {}} />, {
    state,
    fill: (boards) => {
      seeded(boards);
      boards.homeDashboardId = "sales";
    },
  });
  expect(words()).toContain("Sold today");
  expect(controls()).not.toContain("Add widget");
});

test("Organize puts a widget a step up and saves the new order with Done", async () => {
  const state = await open(<OrganizeScreen id="sales" />);
  await pressAction("This month", "Move up");
  await press("Done");
  const [, , layout] = asked(state, "dashboards.saveLayout").at(-1) ?? [];
  expect((layout as { widgets: { id: string }[] }).widgets.map((w) => w.id)).toEqual(["month", "today"]);
  expect(phone.back).toBe(1);
});

test("a widget dragged far past the last one stays right under it, and is saved there", async () => {
  const state = await open(<OrganizeScreen id="sales" />);
  const handle = (name: string) => on().getByLabelText(`Move ${name}`);
  const row = (name: string) => {
    for (let el: Element | null = handle(name); el; el = el.parentElement) if (given.get(el)?.onLayout) return el;
    throw new Error(`no row holds ${name}`);
  };
  const away = () => ["Sold today", "This month"].map((name) => styleOf(row(name)).transform[0].translateY);
  await act(async () => {
    for (const [name, height] of [["Sold today", 60] as const, ["This month", 80] as const])
      given.get(row(name))?.onLayout({ nativeEvent: { layout: { height } } });
  });
  const [pan] = gesturesOf(pans, handle("Sold today"));
  await act(async () => {
    pan?.onActivate({ translationY: 0 });
    pan?.onUpdate({ translationY: 900 });
  });
  expect(away()).toEqual([80, -60]);
  // Let go of, both stay there while the app hasn't heard of it yet, and once it shows the new order.
  const hears = busy();
  pan?.onFinalize({});
  expect(away()).toEqual([80, -60]);
  await act(async () => hears());
  await settle();
  expect(away()).toEqual([80, -60]);
  await press("Done");
  const [, , layout] = asked(state, "dashboards.saveLayout").at(-1) ?? [];
  expect((layout as { widgets: { id: string }[] }).widgets.map((w) => w.id)).toEqual(["month", "today"]);
});

test("a widget taken out in Organize goes at once, and comes back to its place when the server keeps it", async () => {
  const rows = () => controls().filter((name) => /^(Sold today|This month)/.test(name));
  const state = await open(<OrganizeScreen id="sales" />);
  const both = rows();
  await pressAction("Sold today", "Remove");
  await press("Remove");
  expect(asked(state, "dashboards.removeWidget").at(-1)?.at(-1)).toBe("today");
  expect(rows()).toEqual(both.filter((name) => name.startsWith("This month")));
  await open(<OrganizeScreen id="sales" />, {
    fill: (boards) => {
      seeded(boards);
      boards.client.removeWidget = async () => {
        throw new ApiError(500, "internal", "Down");
      };
    },
  });
  await pressAction("Sold today", "Remove");
  await press("Remove");
  expect(words()).toContain("Something went wrong");
  expect(rows()).toEqual(both);
});
