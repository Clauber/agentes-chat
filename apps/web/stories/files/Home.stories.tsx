import type { ApiClient, HomeTile, RecentPlace, WorkingRun } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { type FakeState, fakeDashboardsOf } from "../../test/fake-api";
import { notification } from "../../test/fakes/notifications";
import { ADA_ID, ATLAS_ID, ENG_ID, GENERAL_ID, NOW, ORG_ID, screen, storyI18n } from "../app";
import { dialogOpen, onPage, press } from "../plays";

const meta = {
  title: "Web/Files/Home",
  tags: ["narrow"],
  parameters: {
    covers: {
      route: "/org/$orgId/home",
      files: [
        "pages/HomePage.tsx",
        "components/home/HomePanel.tsx",
        "components/home/HomeSetup.tsx",
        "components/widgets/HomeWidgets.tsx",
        "components/widgets/WidgetBoard.tsx",
        "components/dashboards/DefaultDashboard.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const home = `/org/${ORG_ID}/home`;
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const place = (title: string, channelId: string, excerpt: string, minutes: number): RecentPlace => {
  const at = ago(minutes);
  return {
    kind: "channel",
    channelId,
    threadId: null,
    title,
    channelName: null,
    with: null,
    issueNumber: null,
    artifactId: null,
    codeSessionId: null,
    at,
    did: "read",
    unread: false,
    lastMessage: {
      author: { type: "agent", id: ADA_ID },
      excerpt,
      meta: null,
      mediaKind: null,
      createdAt: at,
      mine: false,
    },
  };
};

const recents = [
  place("engineering", ENG_ID, "The build passed. I added the results to the release notes.", 3),
  place("general", GENERAL_ID, "The team meeting moved to Friday morning.", 8),
];

function prepare(api: ApiClient) {
  const fake = fakeDashboardsOf.get(api);
  fake?.addBoard({ id: "team", title: "Team overview", audience: "workspace" });
  fake?.addBoard({ id: "goals", title: "Quarterly goals", audience: "private" });
  fake?.addWidget("team", {
    agentId: ADA_ID,
    title: "Orders",
    layout: { position: 0, w: 4, h: 2 },
    spec: { kind: "kpi", value: 914, spark: [13, 18, 17, 20, 19, 22, 29] },
  });
}

export const Quiet: StoryObj = screen(home, { prepare });
export const RecentConversations: StoryObj = screen(home, { state: { recents }, prepare });

/** Two things wait on me and an agent finished one. */
const busy: Partial<FakeState> = {
  recents,
  notifications: [
    notification({
      id: "n-question",
      kind: "agent_question",
      waiting: true,
      actors: [{ type: "agent", id: ATLAS_ID }],
      source: { channelId: ENG_ID, questionId: "q-1" },
      latest: { text: "Which tone should the launch email have?" },
      updatedAt: ago(12),
    }),
    notification({
      id: "n-approval",
      kind: "approval",
      waiting: true,
      actors: [{ type: "agent", id: ADA_ID }],
      source: { approvalId: "ap-deploy", channelId: ENG_ID },
      latest: { title: "Run deploy workflow" },
      updatedAt: ago(5),
    }),
    notification({
      id: "n-finished",
      kind: "mission_finished",
      actors: [{ type: "agent", id: ADA_ID }],
      source: { missionId: "mi-old", threadId: "t-old", label: "Fix the sign-in error" },
      updatedAt: ago(90),
    }),
  ],
};

/** An agent at work, and my own Home as I left it: `tiles` over the usual order. */
const working =
  (tiles: HomeTile[] = []) =>
  (api: ApiClient) => {
    const run: WorkingRun = {
      runId: "r-ada",
      agentId: ADA_ID,
      status: "running",
      channelId: ENG_ID,
      channelKind: "channel",
      channelName: "engineering",
      threadId: null,
      startedAt: ago(3),
      createdAt: ago(3),
      label: "Release notes for 2.4",
    };
    api.working = { ...api.working, list: async () => [run] };
    const fake = fakeDashboardsOf.get(api);
    const mine = fake?.addBoard({ kind: "home", tiles });
    if (mine)
      fake?.addWidget(mine.id, {
        agentId: ADA_ID,
        title: "Orders",
        layout: { position: 0, w: 4, h: 2 },
        spec: { kind: "kpi", value: 914, spark: [13, 18, 17, 20, 19, 22, 29] },
      });
  };

/** Every part with something in it, in the usual order. */
export const Everything: StoryObj = screen(home, { state: busy, prepare: working() });

/** My own order: the widgets first, two parts put away, and the panel left alone across the page. */
export const MyOrder: StoryObj = screen(home, {
  state: busy,
  prepare: working([
    { key: "widgets", position: 0 },
    { key: "recents", position: 1 },
    { key: "waiting", position: 2, hidden: true },
    { key: "working", position: 3, hidden: true },
    { key: "done", position: 4 },
    { key: "routines", position: 5 },
  ]),
});

/** Nothing but asking an agent: what brings the rest back stays in the header. */
export const EverythingHidden: StoryObj = screen(home, {
  state: busy,
  prepare: working(
    (["recents", "waiting", "working", "widgets", "done", "routines"] as const).map((key, position) => ({
      key,
      position,
      hidden: true,
    })),
  ),
});

/** The list of parts open: one put away, and the widgets, with none to show yet, say so. */
export const Customize: StoryObj = {
  ...screen(home, {
    state: busy,
    prepare(api) {
      working([
        { key: "waiting", position: 0 },
        { key: "recents", position: 1 },
        { key: "working", position: 2, hidden: true },
        { key: "widgets", position: 3 },
        { key: "done", position: 4 },
        { key: "routines", position: 5 },
      ])(api);
      for (const board of fakeDashboardsOf.get(api)?.boards ?? []) board.widgets = [];
    },
    play: async (context) => {
      await userEvent.click(await onPage(".ac-pagehead__actions [aria-haspopup='dialog']"));
      await dialogOpen(storyI18n(context).t("home.customize.title"));
    },
  }),
  tags: ["narrow", "long-text"],
};

/** A panel's own ⋯. */
export const PanelMenu: StoryObj = screen(home, {
  state: busy,
  prepare: working(),
  play: async (context) => {
    const { t } = storyI18n(context);
    const panel = await onPage(".home-panel[data-part='waiting']");
    await userEvent.click(
      await within(panel).findByRole("button", { name: new RegExp(`^${t("widgets.menu.label")}`) }),
    );
    await expect(await within(document.body).findByRole("menu", {}, { timeout: 5000 })).toBeVisible();
  },
});

/** The list opened from the last panel's ⋯, at the foot of the page, while the widgets were being organized. */
export const CustomizeFromTheFoot: StoryObj = screen(home, {
  state: busy,
  prepare: working(),
  play: async (context) => {
    const { t } = storyI18n(context);
    const customize = t("home.customize.title");
    const head = await onPage(".ac-pagehead");
    await userEvent.click(await within(head).findByRole("button", { name: "More options" }, { timeout: 5000 }));
    await press(t("home.customize.organize"), "menuitem");
    const panel = await onPage(".home-panel[data-part='done']");
    panel.scrollIntoView({ block: "end" });
    await userEvent.click(
      await within(panel).findByRole("button", { name: new RegExp(`^${t("widgets.menu.label")}`) }, { timeout: 5000 }),
    );
    await press(customize, "menuitem");
    // The page goes back up to the button the list hangs from.
    await waitFor(() => expect(head.getBoundingClientRect().top).toBeGreaterThanOrEqual(0), { timeout: 5000 });
    await dialogOpen(customize);
  },
});

/** What waits on me and who works couldn't be read: each panel says so, with its own way to try again. */
export const PanelsFailed: StoryObj = screen(home, {
  prepare(api) {
    prepare(api);
    const down = async () => {
      throw new Error("Offline");
    };
    api.working = { ...api.working, list: down };
    api.missions = { ...api.missions, list: down };
  },
});

function following(api: ApiClient) {
  prepare(api);
  const fake = fakeDashboardsOf.get(api);
  if (fake) fake.defaultDashboardId = "team";
}

/** My own choice of parts couldn't be read, over another dashboard's widgets: the usual parts, and a way to try again. */
export const ChoiceFailed: StoryObj = screen(home, {
  state: busy,
  prepare(api) {
    following(api);
    api.dashboards = {
      ...api.dashboards,
      home: async () => {
        throw new Error("Offline");
      },
    };
  },
});

async function openPicker() {
  const page = within(document.body);
  await userEvent.click(await page.findByRole("combobox", { name: "Switch dashboard" }));
  return within(await page.findByRole("listbox"));
}

export const SwitchDashboard: StoryObj = screen(home, {
  prepare: following,
  play: async () => {
    await openPicker();
  },
});
export const ConfirmDefault: StoryObj = screen(home, {
  prepare(api) {
    prepare(api);
    const fake = fakeDashboardsOf.get(api);
    if (fake) fake.homeDashboardId = "team";
  },
  play: async () => {
    const head = await onPage(".ac-pagehead");
    await userEvent.click(await within(head).findByRole("button", { name: "More options" }, { timeout: 5000 }));
    await press("Set as default for everyone", "menuitem");
    await dialogOpen("Team overview");
  },
});

export const LongTitle: StoryObj = screen(home, {
  locale: "de",
  prepare(api) {
    prepare(api);
    const fake = fakeDashboardsOf.get(api);
    if (!fake) return;
    const board = fake.addBoard({
      title: "Quartalsübersicht für die internationale Zusammenarbeit und Kundenbetreuung",
      audience: "workspace",
    });
    fake.defaultDashboardId = board.id;
  },
});
