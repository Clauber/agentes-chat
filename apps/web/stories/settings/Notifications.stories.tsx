import type { ApiClient, NoticeFrom } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { ADMIN_ROLE_ID, ATLAS_ID, type FakeState } from "../../test/fake-api";
import { ORG_ID, storyI18n } from "../app";
import { dialogOpen, press } from "../plays";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Notifications",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      files: ["components/NoticePrefs.tsx", "components/NoticeFromDialog.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const PATH = `/org/${ORG_ID}/settings/notifications`;

/** Settings › Notifications, as the workspace's owner sees it. */
export const Notifications: StoryObj = { ...settingsScreen(PATH), tags: ["long-text"] };

const from: NoticeFrom = {
  allPeople: false,
  allAgents: false,
  roleIds: [ADMIN_ROLE_ID],
  userIds: ["u-joao"],
  agentIds: [ATLAS_ID],
};
const picked = async (api: ApiClient) => void (await api.notifications.setPrefFrom(ORG_ID, from));

/** Only the ones picked by name: under the levels, a face and a name each. */
export const Selected: StoryObj = {
  ...settingsScreen(PATH, { prepare: picked }),
  tags: ["long-text"],
};

const opened = async (context: { loaded: Record<string, unknown> }) => {
  const { t } = storyI18n(context);
  await press(t("profile.audienceEdit"));
  await dialogOpen();
  return { t, dialog: within(await within(document.body).findByRole("dialog")) };
};

/** The list, opened from there: people, roles and agents together, the ones picked first in each. */
export const SelectedDialog: StoryObj = {
  ...settingsScreen(PATH, { prepare: picked, play: async (context) => void (await opened(context)) }),
  tags: ["long-text"],
};

const TEAM = ["Bea Nogueira", "Caio Prado", "Dara Maximiliane Albuquerque de Vasconcelos", "Eli Souza", "Caio Prado"];
const HELPERS = [
  { name: "Nina", role: "Sales" },
  { name: "Financial Reconciliation Assistant", role: "Closes the month, chases invoices and answers suppliers" },
  { name: "Tom", role: "" },
  { name: "Iara", role: "Purchasing" },
  { name: "Lia", role: "Customer support" },
];
const agentNo = (i: number) => `00000000-0000-4000-8000-00000000c${String(i).padStart(3, "0")}`;

/** A larger team: two people of one name, a long name, an agent with a long role and one with none. */
const largerTeam = (state: FakeState) => {
  const [person] = state.members;
  const [agent] = state.agents;
  if (person && agent) {
    state.members.push(
      ...TEAM.map((name, i) => ({
        ...person,
        userId: `u-${i}`,
        name,
        email: `person${i}@example.com`,
        role: "member" as const,
        handle: `person-${i}`,
      })),
    );
    state.agents.push(...HELPERS.map((h, i) => ({ ...agent, ...h, id: agentNo(i), handle: `helper-${i}` })));
  }
  return state;
};
const pickedMany = async (api: ApiClient) =>
  void (await api.notifications.setPrefFrom(ORG_ID, {
    ...from,
    userIds: TEAM.map((_, i) => `u-${i}`),
    agentIds: HELPERS.map((_, i) => agentNo(i)),
  }));

/** Many picked: the first ones by name, the others counted. */
export const SelectedMany: StoryObj = {
  ...settingsScreen(PATH, { state: largerTeam, prepare: pickedMany }),
  tags: ["long-text"],
};

/** The same in the list: a long name, two people told apart by their email, an agent's long role. */
export const SelectedManyDialog: StoryObj = {
  ...settingsScreen(PATH, {
    state: largerTeam,
    prepare: pickedMany,
    play: async (context) => void (await opened(context)),
  }),
  tags: ["long-text"],
};

/** Every agent picked: each of them is in, and none can be left out alone. */
export const SelectedEveryAgent: StoryObj = settingsScreen(PATH, {
  prepare: picked,
  play: async (context) => {
    const { t, dialog } = await opened(context);
    await userEvent.click(dialog.getByRole("radio", { name: new RegExp(`^${t("noticePrefs.group.agents")}`) }));
    await userEvent.click(await dialog.findByRole("checkbox", { name: new RegExp(t("noticePrefs.from.allAgents")) }));
  },
});

/** A search that finds nobody. */
export const SelectedNoMatch: StoryObj = settingsScreen(PATH, {
  prepare: picked,
  play: async (context) => {
    const { dialog } = await opened(context);
    await userEvent.type(dialog.getByRole("searchbox"), "Zed");
  },
});

/** The level picked for the first time: nobody yet, and the whole list to pick from. */
export const SelectedFirstTime: StoryObj = settingsScreen(PATH, {
  play: async (context) => {
    const { t } = storyI18n(context);
    await press(new RegExp(t("noticePrefs.level.chosen")), "radio");
    await dialogOpen();
  },
});
