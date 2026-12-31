import type { Meta, StoryObj } from "@storybook/react-vite";
import { LODI_ID, withRightHand } from "../../test/fake-api";
import { ORG_ID, screen } from "../app";
import { dialogOpen, press } from "../plays";

const meta = {
  title: "Web/Agents/Right hand dialogs",
  parameters: {
    covers: {
      route: "/org/$orgId/agents/$agentId/",
      files: ["components/RightHandServers.tsx", "components/RightHandSettings.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const LODI = `/org/${ORG_ID}/agents/${LODI_ID}`;

/** How it works: whose permissions it acts with, and what only it does. */
export const HowItWorks: StoryObj = screen(LODI, {
  state: (s) => withRightHand(s),
  play: async () => {
    await press(/^How they work/);
    await dialogOpen("How they work");
  },
});

/** Its look, from its face beside its name: color, eyes, accessory. */
export const ChangeLook: StoryObj = screen(LODI, {
  state: (s) => withRightHand(s),
  play: async () => {
    await press(/^Change .*look/);
    await dialogOpen("Change look");
  },
});

/** The tool servers of the viewer's own right hand: which agent each comes from, and a switch that is theirs alone. */
export const ToolServers: StoryObj = screen(LODI, {
  state: (s) =>
    withRightHand({
      ...s,
      rightHandServers: {
        computer: "Studio Mac",
        servers: [
          { name: "team-calendar", on: true, waits: null, from: "Ada" },
          {
            name: "northwind-warehouse-reporting-staging",
            on: true,
            waits: "room",
            from: "Customer Success Escalations",
          },
          { name: "notes", on: true, waits: "key", from: "Ada" },
          { name: "music", on: false, waits: null, from: null },
        ],
      },
    }),
  play: async () => {
    await press(/^Tool servers on Studio Mac/);
    await dialogOpen("Tool servers on Studio Mac");
  },
});
