import type { Meta, StoryObj } from "@storybook/react-vite";
import { ORG_ID } from "../app";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/About",
  parameters: { covers: { route: "/org/$orgId/settings/$section" } },
} satisfies Meta;
export default meta;

/** Settings › About, which only a self-hosted server has, as the workspace's owner sees it. */
export const About: StoryObj = {
  ...settingsScreen(`/org/${ORG_ID}/settings/about`, { state: { edition: "selfhost" } }),
  tags: ["long-text"],
};

const SERVER_ID = { id: "3f6d2c18-7a41-8e52-9b07-c5d1e48a6f93", waiting: false };

/** The same page for the owner of the server itself, who also gets its ID to copy. */
export const ServerId: StoryObj = settingsScreen(`/org/${ORG_ID}/settings/about`, {
  state: { edition: "selfhost", serverId: { ...SERVER_ID, outdated: false } },
});

/** The same row on a server too old for the calls agentes.chat turned on for it: one line under its title. */
export const ServerIdOutdated: StoryObj = {
  ...settingsScreen(`/org/${ORG_ID}/settings/about`, {
    state: { edition: "selfhost", serverId: { ...SERVER_ID, outdated: true } },
  }),
  tags: ["long-text"],
};
