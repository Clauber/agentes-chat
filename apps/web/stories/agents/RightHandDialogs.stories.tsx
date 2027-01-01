import type { Meta, StoryObj } from "@storybook/react-vite";
import { LODI_ID, withRightHand } from "../../test/fake-api";
import { ORG_ID, screen } from "../app";
import { dialogOpen, press } from "../plays";

const meta = {
  title: "Web/Agents/Right hand dialogs",
  parameters: {
    covers: {
      route: "/org/$orgId/agents/$agentId/",
      files: [
        "components/RightHandInstructions.tsx",
        "components/RightHandServers.tsx",
        "components/RightHandSettings.tsx",
      ],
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

/** What the viewer told their own right hand to always do: said in the chat or written here. */
export const OwnInstructions: StoryObj = screen(LODI, {
  state: (s) => {
    const state = withRightHand(s);
    const [memory] = state.memories;
    if (memory)
      state.memories = [
        "Answer me in short bullet points, with the next step first.",
        "Reports go to me as a table:\n1. what changed\n2. who did it\n3. https://reports.example.com/northwind-industries-holdings/quarterly-operations-review/2026/consolidated",
        "Ok",
      ].map((text, i) => ({
        ...memory,
        id: `own-${i}`,
        agentId: LODI_ID,
        kind: "rule" as const,
        text,
        onlyYou: true,
        removable: true,
        archived: false,
      }));
    return state;
  },
  play: async () => {
    await press(/^Your instructions/);
    await dialogOpen("Your instructions");
  },
});

/** None yet: an example under the field, and that the chat works too. */
export const NoOwnInstructions: StoryObj = screen(LODI, {
  state: (s) => withRightHand({ ...s, memories: [] }),
  play: async () => {
    await press(/^Your instructions/);
    await dialogOpen("Your instructions");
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
