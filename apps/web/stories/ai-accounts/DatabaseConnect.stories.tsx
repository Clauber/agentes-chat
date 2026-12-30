import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { ORG_ID, screen } from "../app";
import { dialogOpen, press } from "../plays";

const STORE = `/org/${ORG_ID}/settings/connectors?apps=store&app=database`;

/** An address typed and connected: the fake server has four databases on it. */
const connected = async () => {
  await press("Connect Database");
  await dialogOpen(/Connect Database/);
  await userEvent.type(
    await within(document.body).findByLabelText("Database address"),
    "postgres://agentes_leitura:password@db.example.com/shop",
  );
  await press("Connect");
  await dialogOpen(/^Databases/);
};

const meta = {
  title: "Web/AI accounts/Database connect",
  parameters: {
    covers: { route: "/org/$orgId/settings/$section", files: ["components/DatabaseConnect.tsx"] },
  },
} satisfies Meta;
export default meta;

/** The app store's Database, then Connect: the address of a read-only user, and how to make one. */
export const ConnectDatabase: StoryObj = screen(STORE, {
  play: async () => {
    await press("Connect Database");
    await dialogOpen(/Connect Database/);
  },
});

/** Connected, on a server with other databases: this one, or every one of them. */
export const WhichDatabases: StoryObj = screen(STORE, { play: connected });

/** The last step: which agent uses it, the likeliest one picked. */
export const WhichAgent: StoryObj = screen(STORE, {
  play: async () => {
    await connected();
    await press("Continue");
    await dialogOpen(/Which agent uses it/);
  },
});
