import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type DashboardList, type DashboardSummary, frozenBoard } from "@agenteschat/client";
import { type OpenTarget, targetPath } from "@agenteschat/client/lib/notifications";
import { LOCALES } from "@agenteschat/i18n/locale";
import { chartAreaTones, chartInk } from "@agenteschat/ui/sky/chart";
import type { CustomWidgetSpec } from "@agenteschat/ui/widgets/custom";
import {
  groundTones,
  isDarkGround,
  restTone,
  WIDGET_GROUNDS,
  WIDGET_VOICES,
  type WidgetLook,
} from "@agenteschat/ui/widgets/look";
import { exampleWidgetSpec } from "@agenteschat/ui/widgets/spec";
import { agentPickNow, chooseAgent, closeAgentPick, openAgentPick } from "../../src/features/dashboards/agent-pick";
import {
  agentsMatching,
  asksInCard,
  barValueText,
  barWords,
  bleedPoints,
  bleedSeries,
  bleedTip,
  boardAfter,
  boardChoices,
  boardKeeper,
  boardMenuKeys,
  boardToOpen,
  confirmTitle,
  dashboardWaitingCard,
  destinationsOf,
  ditherCells,
  dotsFigure,
  exampleWordsOf,
  footprint,
  formatWidgetNumber,
  formatWithUnit,
  goalShare,
  HOME,
  hasTape,
  isDashboardNotice,
  isTall,
  layoutChanged,
  lookChoices,
  lookColors,
  lookShade,
  mixHex,
  moveWidgetTo,
  newWidgetAction,
  newWidgetBarLabel,
  phoneRows,
  previewKind,
  realBoardId,
  roleNamesOf,
  roundRectPath,
  shownButtons,
  shownWidgetTitle,
  sizeFor,
  softCardColor,
  stripCardHeight,
  tapeStripes,
  testKeyOf,
  testPhase,
  topRoundedPath,
  voiceNameInFullInk,
  widgetPreview,
  widgetsInOrder,
  widgetTones,
} from "../../src/features/dashboards/logic";
import {
  chooseOption,
  closeOptionPick,
  openOptionPick,
  optionPickNow,
  PICK_SEARCH_FROM,
  pickText,
} from "../../src/features/dashboards/option-pick";
import { FEATURES } from "../../src/features/i18n/locales";
import { appLinkFromUrl } from "../../src/features/links/app-links";
import {
  boardHref,
  hrefForPush,
  hrefFromUrl,
  notificationHref,
  pushAsNotification,
  widgetHref,
} from "../../src/features/links/logic";
import { routineTitle, targetIcon } from "../../src/features/routines/logic";
import { notification } from "./fixtures";

const board = (over: Partial<DashboardSummary> & { id: string }): DashboardSummary => ({
  kind: "board",
  title: over.id,
  about: "",
  audience: "workspace",
  roleIds: [],
  editPolicy: "viewers",
  pinned: false,
  position: 0,
  owner: null,
  ownerUserId: null,
  mine: false,
  widgetCount: 0,
  thumbs: [],
  viewerCount: 3,
  canEdit: true,
  canManage: false,
  proposal: null,
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:00:00.000Z",
  ...over,
});

/** Example words that say their own key: what a preview gets is visible in the test. */
const words = exampleWordsOf((key) => key.replace("widgets.example.", ""));

describe("dashboards on the phone (ADR 0135)", () => {
  test("the three dashboard notices, and no other", () => {
    expect(isDashboardNotice("widget_alert")).toBe(true);
    expect(isDashboardNotice("widget_failed")).toBe(true);
    expect(isDashboardNotice("dashboard_proposal")).toBe(true);
    expect(isDashboardNotice("approval")).toBe(false);
    expect(isDashboardNotice("routine_failed")).toBe(false);
  });

  test("a waiting dashboard notice: its own word and line, by kind", () => {
    const say = (key: string, values?: Record<string, unknown>) => `${key}${values ? JSON.stringify(values) : ""}`;
    const alert = notification({
      id: "n1",
      kind: "widget_alert",
      waiting: true,
      source: { dashboardId: "d1", widgetId: "w1", agentId: "a1", label: "Sales today" },
      latest: { text: "Sales fell 24% below yesterday." },
    });
    expect(dashboardWaitingCard(alert, say)).toEqual({
      kind: "mobile.dashboards.notice.card.alert",
      title: "Sales fell 24% below yesterday.",
    });
    const roles = notification({
      id: "n2",
      kind: "dashboard_proposal",
      waiting: true,
      source: { dashboardId: "d1", agentId: "a1", label: "Black Friday" },
      latest: { statusTo: "roles", names: ["Sales", "Board"], text: "The team asked for it." },
    });
    expect(dashboardWaitingCard(roles, say)?.title).toBe(
      'widgets.notice.proposalRoles{"title":"Black Friday","roles":"Sales, Board"}',
    );
    const workspace = notification({
      id: "n3",
      kind: "dashboard_proposal",
      source: { dashboardId: "d1", label: "Black Friday" },
      latest: { statusTo: "workspace" },
    });
    const line = dashboardWaitingCard(workspace, say)?.title;
    expect(line).toBe('widgets.notice.proposalWorkspace{"title":"Black Friday"}');
    const failed = notification({ id: "n4", kind: "widget_failed", source: { widgetId: "w1", label: "Visits" } });
    expect(dashboardWaitingCard({ ...failed, latest: {} }, say)).toEqual({
      kind: "mobile.dashboards.notice.card.failed",
      title: "Visits",
    });
    expect(dashboardWaitingCard(notification({ id: "n5", kind: "approval" }), say)).toBeNull();
  });

  test("tones: the chat charts' stroke over their near area tone, in both themes", () => {
    expect(widgetTones("indigo", false)).toEqual({ stroke: chartInk("indigo"), fill: chartAreaTones("indigo")[0] });
    expect(widgetTones("indigo", true)).toEqual({
      stroke: chartInk("indigo", true),
      fill: chartAreaTones("indigo", true)[0],
    });
    expect(widgetTones("indigo", true).stroke).not.toBe(widgetTones("indigo", false).stroke);
  });

  test("the dither: a Bayer threshold, denser with more density, empty at zero", () => {
    const count = (cells: Uint8Array) => cells.reduce((a, b) => a + b, 0);
    expect(ditherCells(4, 4, 0).length).toBe(16);
    expect(count(ditherCells(4, 4, 0))).toBe(0);
    expect(count(ditherCells(4, 4, 1))).toBe(16);
    expect(count(ditherCells(8, 8, 0.25))).toBeLessThan(count(ditherCells(8, 8, 0.6)));
    expect(ditherCells(0, 3, 0.5).length).toBe(0);
  });

  test("bar and rounded shapes are finite SVG paths; a bar's outline leaves its bottom open", () => {
    const closed = topRoundedPath(0.75, 0.75, 20, 40, 4);
    const open = topRoundedPath(0.75, 0.75, 20, 40, 4, false);
    expect(closed.endsWith("Z")).toBe(true);
    expect(open.endsWith("Z")).toBe(false);
    expect(closed).not.toContain("NaN");
    // A bar lower than its radius still draws.
    expect(topRoundedPath(0, 0, 10, 2, 4)).not.toContain("NaN");
    expect(roundRectPath(0, 0, 10, 10, 3).startsWith("M3 0")).toBe(true);
    expect(roundRectPath(0, 0, 4, 4, 9)).not.toContain("-");
  });

  test("the 2-column board: widgets half the board wide or more take a row, quarter ones pair up in order", () => {
    const item = (id: string, w: 2 | 4 | 8) => ({ id, w });
    const rows = phoneRows([item("a", 2), item("b", 2), item("c", 4), item("d", 2), item("e", 8), item("f", 2)]);
    expect(rows.map((r) => r.map((x) => x.id))).toEqual([["a", "b"], ["c"], ["d"], ["e"], ["f"]]);
    expect(phoneRows([])).toEqual([]);
    expect(phoneRows([item("a", 2), item("b", 2), item("c", 2)]).map((r) => r.length)).toEqual([2, 1]);
  });

  test("widgets in their board's order", () => {
    const w = (id: string, position: number) => ({ id, layout: { position } });
    expect(widgetsInOrder([w("b", 2), w("a", 0), w("c", 1)]).map((x) => x.id)).toEqual(["a", "c", "b"]);
  });

  test("numbers as people read them, with a unit where a chart puts it", () => {
    expect(formatWidgetNumber(18420, "pt-BR")).toBe("18.420");
    expect(formatWidgetNumber(4.256, "en")).toBe("4.26");
    expect(formatWidgetNumber(186.44, "en")).toBe("186.4");
    expect(formatWithUnit(9200, "R$", "pt-BR")).toBe("R$ 9.200");
    expect(formatWithUnit(42, "%", "en")).toBe("42%");
    expect(formatWithUnit(6, "min", "en")).toBe("6 min");
    expect(formatWithUnit(6, undefined, "en")).toBe("6");
  });

  test("bars keep every label while there's room, else every n-th; values only with room", () => {
    expect(barWords(5, 300)).toEqual({ every: 1, values: true });
    expect(barWords(24, 150).every).toBeGreaterThan(1);
    expect(barWords(24, 150).values).toBe(false);
    expect(barWords(0, 300)).toEqual({ every: 1, values: false });
  });

  test("a goal fills 0 to 1", () => {
    expect(goalShare(62)).toBe(0.62);
    expect(goalShare(140)).toBe(1);
    expect(goalShare(-5)).toBe(0);
  });

  test("the New widget preview: nothing until asked, the format or the suggestion's kind, its width", () => {
    expect(widgetPreview("  ", "auto", null, words)).toBeNull();
    expect(previewKind("auto", null)).toBe("kpi");
    expect(previewKind("auto", "bars")).toBe("bars");
    expect(previewKind("line", "bars")).toBe("line");
    const kpi = widgetPreview("today's sales vs. yesterday", "auto", null, words);
    expect(kpi).toMatchObject({ kind: "kpi", w: 2 });
    // The ask is never the title: the screen names the preview (a suggestion's title, else the kind's word).
    expect(kpi).not.toHaveProperty("title");
    expect(kpi?.spec).toMatchObject({ kind: "kpi", note: "vsYesterday" });
    const line = widgetPreview("visits", "line", null, words);
    expect(line).toMatchObject({ kind: "line", w: 4 });
    const days = [1, 2, 3, 4, 5, 6, 7].map((i) => `days.d${i}`);
    expect(line?.spec.kind === "line" ? line.spec.labels : []).toEqual(days);
  });

  test("a widget's title: its own, else the kind's word or New widget while it is built, never the ask", () => {
    const say = (key: string) => `<${key}>`;
    expect(shownWidgetTitle("Visits on the site", "line", say)).toBe("Visits on the site");
    expect(shownWidgetTitle("  ", "line", say)).toBe("<widgets.kinds.line>");
    expect(shownWidgetTitle("", null, say)).toBe("<dashboards.newWidget.title>");
    expect(shownWidgetTitle(undefined, "auto", say)).toBe("<dashboards.newWidget.title>");
  });

  test("a test covers the ask, the agent and the format, nothing else", () => {
    const key = testKeyOf(" visits today ", "a1", "auto");
    expect(testKeyOf("visits today", "a1", "auto")).toBe(key);
    expect(testKeyOf("visits this week", "a1", "auto")).not.toBe(key);
    expect(testKeyOf("visits today", "a2", "auto")).not.toBe(key);
    expect(testKeyOf("visits today", "a1", "line")).not.toBe(key);
    expect(testKeyOf("visits today", null, "auto")).not.toBe(key);
  });

  test("New widget's test: testing, built, failed, or stale once the ask, agent or format changed", () => {
    const key = testKeyOf("visits", "a1", "auto");
    const at = (status: "building" | "updating" | "ok" | "failed", currentKey = key, pending = false) =>
      testPhase({ pending, draft: { status }, testedKey: key, currentKey });
    expect(testPhase({ pending: false, draft: null, testedKey: null, currentKey: key })).toBe("untested");
    expect(testPhase({ pending: true, draft: null, testedKey: null, currentKey: key })).toBe("testing");
    expect(at("building")).toBe("testing");
    expect(at("updating")).toBe("testing");
    expect(at("ok")).toBe("ok");
    expect(at("failed")).toBe("failed");
    expect(at("ok", testKeyOf("visits", "a1", "line"))).toBe("stale");
    expect(at("failed", testKeyOf("visits", "a2", "auto"))).toBe("stale");
    // Testing again: the new test is under way whatever the old draft was.
    expect(at("ok", key, true)).toBe("testing");
    // Create only after a successful test of what is asked now.
    expect(newWidgetAction("ok")).toBe("create");
    const others = (["untested", "testing", "failed", "stale"] as const).map(newWidgetAction);
    expect(others).toEqual(["test", "test", "test", "test"]);
  });

  test("Create sends the person's title only when it differs from the agent's", () => {
    expect(confirmTitle(null, "Visits on the site")).toBeUndefined();
    expect(confirmTitle("  Visits on the site ", "Visits on the site")).toBeUndefined();
    expect(confirmTitle("   ", "Visits on the site")).toBeUndefined();
    expect(confirmTitle(" Site visits ", "Visits on the site")).toBe("Site visits");
  });

  test("where a new widget goes: My Home first, then the boards the person edits", () => {
    const list: DashboardList = {
      home: null,
      dashboards: [
        board({ id: "b", title: "Sales", position: 2 }),
        board({ id: "a", title: "Support", position: 1 }),
        board({ id: "p", title: "Pinned", position: 9, pinned: true }),
        board({ id: "ro", title: "Finance", canEdit: false }),
        board({ id: "h", kind: "home", title: "" }),
      ],
      homeDashboardId: null,
    };
    expect(destinationsOf(list).map((d) => d.id)).toEqual([HOME, "p", "a", "b"]);
    expect(destinationsOf(undefined).map((d) => d.id)).toEqual([HOME]);
    expect(realBoardId(HOME, "home-1")).toBe("home-1");
    expect(realBoardId(HOME, undefined)).toBeNull();
    expect(realBoardId("b", "home-1")).toBe("b");
  });

  test("a board's roles by name, one gone left out", () => {
    expect(
      roleNamesOf(
        ["b", "x"],
        [
          { id: "a", name: "Sales" },
          { id: "b", name: "Board" },
        ],
      ),
    ).toEqual(["Board"]);
  });

  test("Organize: a widget takes the place it is dropped at; a home board's tiles keep theirs", () => {
    const tile = (id: string) => ({ id, type: "tile" as const });
    const widget = (id: string) => ({ id, type: "widget" as const });
    const items = [tile("waiting"), widget("a"), tile("working"), widget("b"), widget("c")];
    const moved = (from: number, to: number) => moveWidgetTo(items, from, to).map((x) => x.id);
    expect(moved(1, 0)).toEqual(["waiting", "b", "working", "a", "c"]);
    expect(moved(0, 2)).toEqual(["waiting", "b", "working", "c", "a"]);
    expect(moved(2, 0)).toEqual(["waiting", "c", "working", "a", "b"]);
    for (const [from, to] of [
      [0, -1],
      [2, 3],
      [5, 0],
      [-1, 0],
    ] as const)
      expect(moved(from, to)).toEqual(items.map((x) => x.id));
  });

  test("a size is drawn as the room it takes on the board: its share of the columns and of the tallest's rows", () => {
    expect(footprint("2x2")).toEqual({ wide: 0.25, tall: 0.5 });
    expect(footprint("4x3")).toEqual({ wide: 0.5, tall: 0.75 });
    expect(footprint("8x4")).toEqual({ wide: 1, tall: 1 });
  });

  test("Organize saves only a change: the order or a size", () => {
    const a = { id: "a", w: 2, h: 2 };
    const b = { id: "b", w: 4, h: 2 };
    expect(layoutChanged([a, b], [a, b])).toBe(false);
    expect(layoutChanged([a, b], [b, a])).toBe(true);
    expect(layoutChanged([a, b], [{ ...a, h: 3 }, b])).toBe(true);
    expect(layoutChanged([a, b], [a])).toBe(true);
    // Only a widget 4 rows tall draws its data big on the phone.
    expect([isTall(2), isTall(3), isTall(4)]).toEqual([false, false, true]);
  });

  test("Dashboards opens on the board last looked at, else on the one Home shows", () => {
    const list = { dashboards: [board({ id: "a" }), board({ id: "b" })], homeDashboardId: "b" };
    expect(boardToOpen(list, "a")).toBe("a");
    expect(boardToOpen(list, null)).toBe("b");
    // One deleted, or no longer shown to them.
    expect(boardToOpen(list, "gone")).toBe("b");
    expect(boardToOpen({ ...list, homeDashboardId: null }, "gone")).toBe(HOME);
    // My Home needs no list, and one looked at before opens while the list is on its way.
    expect(boardToOpen(undefined, HOME)).toBe(HOME);
    expect(boardToOpen(undefined, "a")).toBe("a");
    expect(boardToOpen(undefined, null)).toBeNull();
    // With no list to say so, there is always My Home.
    expect(boardToOpen(undefined, null, true)).toBe(HOME);
  });

  test("a board deleted from its own page gives way to the one on Home, else to the workspace's", () => {
    expect(boardAfter({ homeDashboardId: "h", defaultDashboardId: "d" }, "x")).toBe("h");
    expect(boardAfter({ homeDashboardId: "x", defaultDashboardId: "d" }, "x")).toBe("d");
    expect(boardAfter({ homeDashboardId: "x", defaultDashboardId: "x" }, "x")).toBe(HOME);
    expect(boardAfter(undefined, "x")).toBe(HOME);
  });

  test("the boards one may look at: My Home, everyone's, their roles', then theirs alone, pinned ones first", () => {
    const boards = [
      board({ id: "mine", audience: "private" }),
      board({ id: "roles", audience: "roles" }),
      board({ id: "all" }),
      board({ id: "top", pinned: true, position: 9 }),
    ];
    expect(boardChoices(boards).map(({ id, seen }) => [id, seen])).toEqual([
      [HOME, "home"],
      ["top", "workspace"],
      ["all", "workspace"],
      ["roles", "roles"],
      ["mine", "mine"],
    ]);
  });

  test("the agent asked about the numbers is the one who keeps every widget, and nobody in particular when several do", () => {
    expect(boardKeeper([{ agentId: "a" }, { agentId: "a" }])).toBe("a");
    expect(boardKeeper([{ agentId: "a" }, { agentId: "b" }])).toBeNull();
    expect(boardKeeper([])).toBeNull();
  });

  test("a board's menu offers only what the viewer may do; My Home is only organized", () => {
    const manager = { kind: "board" as const, canEdit: true, canManage: true, audience: "workspace" as const };
    expect(boardMenuKeys({ ...manager, pinned: false })).toEqual([
      "home",
      "organize",
      "share",
      "edit",
      "pin",
      "delete",
    ]);
    expect(boardMenuKeys({ ...manager, pinned: true })).toContain("unpin");
    const privateBoard = { ...manager, audience: "private" as const, pinned: false };
    expect(boardMenuKeys(privateBoard)).toEqual(["home", "organize", "share", "edit", "delete"]);
    expect(boardMenuKeys({ ...manager, canManage: false, pinned: false })).toEqual(["home", "organize", "edit"]);
    expect(boardMenuKeys({ ...manager, canEdit: false, canManage: false, pinned: false })).toEqual(["home"]);
    const home = { ...manager, kind: "home" as const, audience: "private" as const, pinned: false };
    expect(boardMenuKeys(home, true)).toEqual(["organize"]);
  });

  test("a workspace being deleted offers no change to a board: only Use on Home, as on the web", () => {
    const manager = { kind: "board" as const, canEdit: true, canManage: true, audience: "workspace" as const };
    const deleting = { deletion: { dueAt: null, requestedAt: null, requestedBy: null } };
    const board = frozenBoard({ ...manager, pinned: false }, deleting);
    expect(board).toMatchObject({ canEdit: false, canManage: false });
    expect(boardMenuKeys(board)).toEqual(["home"]);
    expect(boardMenuKeys(frozenBoard({ ...manager, kind: "home" as const, pinned: false }, deleting), true)).toEqual(
      [],
    );
    expect(frozenBoard({ ...manager, pinned: false }, { deletion: undefined })).toMatchObject({ canEdit: true });
  });

  test("Use on Home: any board seen; on Início it offers Remove; My Home brings Início back", () => {
    const viewer = { kind: "board" as const, canEdit: false, canManage: false, audience: "workspace" as const };
    expect(boardMenuKeys({ ...viewer, pinned: false }, true)).toEqual(["unhome"]);
    const home = { ...viewer, kind: "home" as const, canEdit: true, audience: "private" as const, pinned: false };
    expect(boardMenuKeys(home, false)).toEqual(["home", "organize"]);
  });

  test("a new widget's size: the one picked, else its kind's (ADR 0135 §23)", () => {
    expect(sizeFor("kpi", null)).toBe("2x2");
    expect(sizeFor("goal", null)).toBe("2x2");
    expect(sizeFor("bars", null)).toBe("4x2");
    expect(sizeFor("list", null)).toBe("4x3");
    expect(sizeFor("days", null)).toBe("4x3");
    expect(sizeFor("kpi", "8x4")).toBe("8x4");
    expect(widgetPreview("sales", "kpi", null, words, "8x4")).toMatchObject({ size: "8x4", w: 8, h: 4 });
    expect(widgetPreview("sales", "line", null, words)).toMatchObject({ size: "4x2", w: 4, h: 2 });
  });
});

describe("dashboards in links, notifications and routines", () => {
  test("a board, My Home, a widget, else the Dashboards list", () => {
    expect(boardHref("d1")).toBe("/board/d1");
    expect(boardHref(HOME)).toBe("/board/home");
    expect(boardHref(undefined)).toBe("/dashboards");
    expect(widgetHref("w1")).toBe("/widget/w1");
    expect(widgetHref(undefined, "d1")).toBe("/board/d1");
    expect(widgetHref("../x", null)).toBe("/dashboards");
  });

  test("agenteschat:// links to dashboards and widgets", () => {
    expect(hrefFromUrl("agenteschat://dashboards")).toBe("/dashboards");
    expect(hrefFromUrl("agenteschat://board/d1")).toBe("/board/d1");
    expect(hrefFromUrl("agenteschat://widget/w1")).toBe("/widget/w1");
    expect(hrefFromUrl("agenteschat://board")).toBeNull();
    expect(hrefFromUrl("agenteschat://widget/../x")).toBeNull();
  });

  test("the web's dashboards, a board and a widget open on Home or a board, as the app's screens", () => {
    const to = (path: string) => {
      const link = appLinkFromUrl(`https://app.agentes.chat/org/org-1${path}`);
      const href = link && "href" in link ? link.href : "";
      return new URLSearchParams(href.slice("/link?".length)).get("to");
    };
    expect(to("/dashboards")).toBe("/dashboards");
    expect(to("/dashboards/d1")).toBe("/board/d1");
    expect(to("/dashboards/d1?widget=w1")).toBe("/widget/w1");
    expect(to("/home?widget=w1")).toBe("/widget/w1");
    expect(to("/home")).toBe("/");
    expect(to("/dashboards/..")).toBeNull();
  });

  test("every dashboards target the web opens has a screen on the phone", () => {
    const screen = (target: OpenTarget) => {
      const link = appLinkFromUrl(`https://app.agentes.chat${targetPath("org-1", target)}`);
      const href = link && "href" in link ? link.href : "";
      return new URLSearchParams(href.slice("/link?".length)).get("to");
    };
    expect(screen({ to: "/org/$orgId/home" })).toBe("/");
    expect(screen({ to: "/org/$orgId/home", search: { widget: "w1" } })).toBe("/widget/w1");
    expect(screen({ to: "/org/$orgId/dashboards" })).toBe("/dashboards");
    expect(screen({ to: "/org/$orgId/dashboards/$dashboardId", params: { dashboardId: "d1" } })).toBe("/board/d1");
    expect(
      screen({ to: "/org/$orgId/dashboards/$dashboardId", params: { dashboardId: "d1" }, search: { widget: "w1" } }),
    ).toBe("/widget/w1");
  });

  test("an alert or a failure opens its widget; a request to publish, its board", () => {
    const source = { dashboardId: "d1", widgetId: "w1", agentId: "a1", label: "Sales" };
    expect(notificationHref(notification({ id: "n1", kind: "widget_alert", source }))).toBe("/widget/w1");
    expect(notificationHref(notification({ id: "n2", kind: "widget_failed", source }))).toBe("/widget/w1");
    expect(notificationHref(notification({ id: "n3", kind: "widget_failed", source: { dashboardId: "d1" } }))).toBe(
      "/board/d1",
    );
    expect(notificationHref(notification({ id: "n4", kind: "dashboard_proposal", source }))).toBe("/board/d1");
  });

  test("a push for a widget carries its ids and opens it", () => {
    const push = { kind: "widget_alert", dashboardId: "d1", widgetId: "w1", agentId: "a1" };
    expect(pushAsNotification(push).source).toMatchObject({ dashboardId: "d1", widgetId: "w1" });
    expect(hrefForPush(push)).toBe("/widget/w1");
    expect(hrefForPush({ kind: "dashboard_proposal", dashboardId: "d1" })).toBe("/board/d1");
  });

  test("a widget's routine: its widget's title and a chart", () => {
    const widget = { id: "w1", dashboardId: "d1", title: "Sales today" };
    expect(routineTitle({ name: "Refresh Sales today", prompt: "", widget })).toBe("Sales today");
    expect(routineTitle({ name: "Daily report", prompt: "", widget: null })).toBe("Daily report");
    expect(targetIcon({ type: "widget", widgetId: "w1", dashboardId: "d1" })).toBe("chart");
  });
});

describe("the widget card", () => {
  test("a soft surface: the raised white on the light board, 78% of the raised tone over the dark one", () => {
    expect(softCardColor("#ffffff", "#f2f2f7", false)).toBe("#ffffff");
    expect(softCardColor("#1c1c1b", "#0f0f0e", true)).toBe(mixHex("#1c1c1b", "#0f0f0e", 0.78));
    expect(mixHex("#ffffff", "#000000", 0.5)).toBe("#808080");
    expect(mixHex("#1c1c1b", "#0f0f0e", 1)).toBe("#1c1c1b");
    // Not a hex color: the first one back.
    expect(mixHex("red", "#000000", 0.5)).toBe("red");
  });

  test("a number's trend and a bare line run along the card's bottom; a line with labels or a note doesn't", () => {
    expect(bleedSeries({ kind: "kpi", value: 3, spark: [1, 2, 3] }, false)).toEqual([1, 2, 3]);
    expect(bleedSeries({ kind: "kpi", value: 3, spark: [1, 2, 3] }, true)).toEqual([1, 2, 3]);
    expect(bleedSeries({ kind: "kpi", value: 3, spark: [1] }, false)).toBeNull();
    expect(bleedSeries({ kind: "kpi", value: 3 }, false)).toBeNull();
    const line = { kind: "line" as const, labels: ["a", "b"], values: [1, 2] };
    expect(bleedSeries(line, false)).toEqual([1, 2]);
    expect(bleedSeries(line, true)).toBeNull();
    expect(bleedSeries({ ...line, note: "up" }, false)).toBeNull();
    // On the home's strip a line always runs along the foot: its last value and note stand above it.
    expect(bleedSeries({ ...line, note: "up" }, false, true)).toEqual([1, 2]);
    expect(bleedSeries({ kind: "bars", labels: ["a"], values: [1] }, false)).toBeNull();
    expect(bleedSeries(null, false)).toBeNull();
  });

  test("a tapped point of the trend says its date and the value with the number's unit, as the chat's points do", () => {
    const kpi = bleedTip(
      { kind: "kpi", value: 3, prefix: "R$", spark: [1200, 1800], sparkLabels: ["1 nov", "8 nov"] },
      "pt-BR",
    );
    expect(kpi?.(1)).toBe("8 nov · R$ 1.800");
    // No labels: the value alone; a suffix reads after it.
    expect(bleedTip({ kind: "kpi", value: 3, suffix: "%", spark: [4, 5] }, "en")?.(0)).toBe("4%");
    // A prefix and a suffix both read: a value in thousands never loses its "k".
    expect(bleedTip({ kind: "kpi", value: 3, prefix: "$", suffix: "k", spark: [41.5, 45.3] }, "en")?.(1)).toBe(
      "$ 45.3 k",
    );
    expect(bleedTip({ kind: "line", labels: ["a", "b"], values: [1, 2.5], unit: "ms" }, "en")?.(1)).toBe("b · 2.5 ms");
    expect(bleedTip({ kind: "bars", labels: ["a"], values: [1] }, "en")).toBeNull();
    expect(bleedTip(null, "en")).toBeNull();
  });

  test("the edge-to-edge line starts at the left edge, leaves room for its square and for the fade", () => {
    const points = bleedPoints([0, 5, 10], 206, 50);
    expect(points[0]?.[0]).toBe(0);
    expect(points[2]?.[0]).toBe(200);
    // The highest value at the top padding, the lowest at 62% of the height.
    expect(points[2]?.[1]).toBe(6);
    expect(points[0]?.[1]).toBe(31);
    expect(points.every(([, y]) => y >= 6 && y <= 31)).toBe(true);
    // A flat series sits low, all on one line.
    const flat = bleedPoints([4, 4], 100, 50);
    expect(flat[0]?.[1]).toBe(flat[1]?.[1]);
    expect(bleedPoints([], 100, 50)).toEqual([]);
    expect(bleedPoints([1, 2], 0, 50)).toEqual([]);
  });

  test("a bar's value is only the number, whole when it fits, else short; never cut", () => {
    expect(barValueText(48, "en", 40)).toBe("48");
    expect(barValueText(18420, "en", 60)).toBe("18,420");
    expect(barValueText(18420, "en", 30)).toBe("18.4K");
    expect(barValueText(1250000, "en", 20)).toBe("1.3M");
    expect(barValueText(48, "en", 30)).not.toContain("…");
  });

  test("a card on the home's strip grows with the words in it, and stops where they do", () => {
    expect(stripCardHeight(1)).toBe(176);
    // Smaller words leave the cards their height, or the strip would have less room for the charts.
    expect(stripCardHeight(0.8)).toBe(176);
    expect(stripCardHeight(1.15)).toBe(202);
    expect(stripCardHeight(1.3)).toBe(229);
    expect(stripCardHeight(3.1)).toBe(229);
  });
});

describe("New widget: the card is the form", () => {
  test("the ask is a field before the first test and while it's edited; else a folded line", () => {
    expect(asksInCard("untested", false)).toBe(true);
    expect(asksInCard("ok", false)).toBe(false);
    expect(asksInCard("stale", false)).toBe(false);
    expect(asksInCard("failed", false)).toBe(false);
    expect(asksInCard("testing", false)).toBe(false);
    expect(asksInCard("ok", true)).toBe(true);
  });

  test("the bar says Create after a good test, Test again after a stale or failed one, else Test", () => {
    expect(newWidgetBarLabel("ok")).toBe("create");
    expect(newWidgetBarLabel("stale")).toBe("testAgain");
    expect(newWidgetBarLabel("failed")).toBe("testAgain");
    expect(newWidgetBarLabel("untested")).toBe("test");
    expect(newWidgetBarLabel("testing")).toBe("test");
  });
});

describe("Who looks after it", () => {
  const agents = [
    { id: "a1", name: "Theo", role: "Sales analyst" },
    { id: "a2", name: "Nina", role: "Atendimento" },
    { id: "a3", name: "Lia", role: null },
  ];

  test("a search keeps agents by name or role, accents and case aside, in their order", () => {
    expect(agentsMatching(agents, "").map((a) => a.id)).toEqual(["a1", "a2", "a3"]);
    expect(agentsMatching(agents, "  ").map((a) => a.id)).toEqual(["a1", "a2", "a3"]);
    expect(agentsMatching(agents, "THEO").map((a) => a.id)).toEqual(["a1"]);
    expect(agentsMatching(agents, "sales").map((a) => a.id)).toEqual(["a1"]);
    expect(agentsMatching(agents, "atendímento").map((a) => a.id)).toEqual(["a2"]);
    expect(agentsMatching(agents, "zzz")).toEqual([]);
  });

  test("the picked agent goes back to the card at once, and nothing goes back once it closed", () => {
    const applied: string[] = [];
    openAgentPick({ agentId: "a1", apply: (id) => applied.push(id) });
    chooseAgent("a2");
    expect(applied).toEqual(["a2"]);
    expect(agentPickNow()?.agentId).toBe("a2");
    closeAgentPick();
    chooseAgent("a3");
    expect(applied).toEqual(["a2"]);
    expect(agentPickNow()).toBeNull();
  });
});

describe("one of many, on a pushed screen", () => {
  const src = (path: string) => readFileSync(join(import.meta.dir, "../../src/features", path), "utf8");

  test("the pick goes back to the form at once, and nothing goes back once the form closed", () => {
    const applied: string[] = [];
    openOptionPick({
      title: "Onde entrega",
      value: "c1",
      options: [
        { key: "c1", label: "#geral" },
        { key: "dm", label: "DM", sub: "Só você vê" },
      ],
      apply: (key) => applied.push(key),
    });
    chooseOption("dm");
    expect(applied).toEqual(["dm"]);
    expect(optionPickNow()).toMatchObject({ value: "dm" });
    closeOptionPick();
    chooseOption("c1");
    expect(applied).toEqual(["dm"]);
    expect(optionPickNow()).toBeNull();
  });

  test("a pick of several checks and unchecks, and the form follows each tap", () => {
    const applied: string[][] = [];
    openOptionPick({
      many: true,
      title: "Cargos",
      values: ["r1"],
      options: [
        { key: "r1", label: "Vendas" },
        { key: "r2", label: "Suporte" },
      ],
      apply: (keys) => applied.push(keys),
    });
    chooseOption("r2");
    chooseOption("r1");
    expect(applied).toEqual([["r1", "r2"], ["r2"]]);
    const now = optionPickNow();
    expect(now?.many ? now.values : null).toEqual(["r2"]);
    closeOptionPick();
  });

  test("a search reads an option's words, its line, its group and its keywords, from the picker sheet's count", () => {
    expect(pickText({ key: "k", label: "Resumo", sub: "Toda manhã", group: "Equipe", keywords: "daily" })).toBe(
      "Resumo Toda manhã Equipe daily",
    );
    expect(pickText({ key: "k", label: "#geral" })).toBe("#geral");
    expect(PICK_SEARCH_FROM).toBe(9);
  });

  test("a board's screens: no bare spinner", () => {
    for (const name of ["Board", "Organize", "Widget", "WidgetEdit"])
      expect({ name, spinner: src(`dashboards/${name}Screen.tsx`).includes("ActivityIndicator") }).toEqual({
        name,
        spinner: false,
      });
  });
});

describe("a widget's look (ADR 0324)", () => {
  const night: WidgetLook = { ground: "night", voice: "sans", texture: "plain" };

  test("at rest its charts keep the ground's rest tone on the reader's card; lit, its accent on its own ground", () => {
    const rest = lookShade(night, false, false);
    expect(rest.tones).toEqual(groundTones("night", false));
    expect(rest.chart).toEqual([restTone("night", false), restTone("night", false)]);
    expect(rest.dark).toBe(false);
    const lit = lookShade(night, true, false);
    expect(lit.chart).toEqual([groundTones("night", false).accent, groundTones("night", false).accent]);
    // The night ground is dark in a light theme: what is drawn on it draws as on a dark card.
    expect(isDarkGround("night", false)).toBe(true);
    expect(lit.dark).toBe(true);
    // A light ground in the dark theme draws as on a light card once lit.
    expect(lookShade({ ...night, ground: "paper" }, true, true).dark).toBe(isDarkGround("paper", true));
  });

  test("a lit ground takes the card's colors: ground, words, lines, plates, status and the main button", () => {
    const t = groundTones("sea", false);
    const colors = lookColors({ bg: "#ffffff", ink: "#000000", action: "#0000ff", amber: "#ff8800" }, t);
    expect(colors).toMatchObject({ bg: t.ground, surfaceRaised: t.ground, ink: t.ink, muted: t.muted, line: t.line });
    expect(colors).toMatchObject({ plate: t.plate, ok: t.good, danger: t.bad, action: t.go, onAction: t.goInk });
    expect(colors).toMatchObject({ tonal: mixHex(t.ink, t.ground, 0.11) });
    // A color the look has no say on stays the app's.
    expect(colors.amber).toBe("#ff8800");
  });

  test("a big number in dots: every separator its round dot, the digits as written", () => {
    expect(dotsFigure("1,234.5")).toBe("1.234.5");
    expect(dotsFigure("12\u00a0480")).toBe("12.480");
    expect(dotsFigure("42")).toBe("42");
    expect(dotsFigure("12\u202f480,5")).toBe("12.480.5");
  });

  test("the picker: Standard first, then every ground, the last row kept as wide as the others", () => {
    const rows = lookChoices(6);
    expect(rows.every((row) => row.length === 6)).toBe(true);
    expect(rows.flat().filter(Boolean)).toEqual(["standard", ...WIDGET_GROUNDS]);
    expect(rows.at(-1)?.at(-1)).toBeNull();
  });

  test("the picker's dots name stays in full ink while it isn't taken, and steps back only when the row is off", () => {
    expect(voiceNameInFullInk("dots", "sans", false)).toBe(true);
    expect(voiceNameInFullInk("dots", "dots", false)).toBe(false);
    expect(voiceNameInFullInk("dots", "sans", true)).toBe(false);
    expect(WIDGET_VOICES.filter((v) => v !== "dots").some((v) => voiceNameInFullInk(v, "dots", false))).toBe(false);
  });

  test("the tape is the custom kind's own, drawn along the card's foot", () => {
    expect(hasTape({ kind: "custom", parts: [{ type: "number", value: 3 }, { type: "tape" }] })).toBe(true);
    expect(hasTape({ kind: "custom", parts: [{ type: "number", value: 3 }] })).toBe(false);
    expect(hasTape({ kind: "kpi", value: 3 })).toBe(false);
    expect(hasTape(null)).toBe(false);
  });

  test("a button this person can't carry out isn't drawn, and the rest keep their place in the widget's list", () => {
    const spec: CustomWidgetSpec = {
      kind: "custom",
      parts: [{ type: "number", key: "days" }],
      buttons: [
        { label: "Docs", action: { open: "https://example.com" } },
        { label: "Reset", action: { set: { days: 0 } } },
      ],
    };
    expect(shownButtons(spec).map((b) => b.index)).toEqual([0, 1]);
    const shown = shownButtons(spec, (action) => !("open" in action));
    expect(shown).toEqual([{ button: { label: "Reset", action: { set: { days: 0 } } }, index: 1 }]);
  });

  test("the tape's stripes slant as the web's, 7 wide every 14, from past its left edge to its right", () => {
    expect(tapeStripes(0, 10)).toBe("");
    const d = tapeStripes(100, 10);
    const stripes = d.split("Z").filter(Boolean);
    // The first starts left of the band, so the corner is striped too.
    expect(stripes[0]?.startsWith("M-10 10")).toBe(true);
    // A stripe is 7 wide across its slant: 7√2 along the band's edge.
    expect(stripes[0]).toContain(`L${Number((-10 + 7 * Math.SQRT2).toFixed(2))} 10`);
    // Stripes every 14 across, so 14√2 along the edge, until the band's end.
    expect(stripes.length).toBe(Math.ceil(110 / (14 * Math.SQRT2)));
  });

  test("New widget's custom example: a count, its record in the caption and a button that zeroes it", () => {
    const say = (key: string) =>
      ({
        "mobile.dashboards.example.customUnit": "days",
        "mobile.dashboards.example.customCaption": "Record: {record} days",
        "mobile.dashboards.example.customButton": "Reset",
      })[key] ?? key;
    const spec = exampleWidgetSpec("custom", exampleWordsOf(say));
    expect(spec).toMatchObject({
      kind: "custom",
      parts: [
        { type: "number", key: "days", unit: "days" },
        { type: "caption", text: "Record: {record} days" },
      ],
      buttons: [{ label: "Reset", action: { set: { days: 0 } } }],
    });
  });

  test("every language's custom caption keeps {record} as written, for the card to fill", () => {
    for (const { code } of LOCALES) {
      const example = (FEATURES[code] as { dashboards?: { example?: Record<string, string> } }).dashboards?.example;
      expect(`${code}: ${example?.customCaption ?? ""}`).toContain("{record}");
    }
  });
});
