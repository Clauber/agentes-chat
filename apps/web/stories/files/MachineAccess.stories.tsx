import type { ApiClient, Machine } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { fakeDevicesOf, fakeMachinesOf, NOW } from "../../test/fake-api";
import { acmeDevices, acmeState, LIA, MAC, ORG_ID, THEO } from "../../test/fixtures/devices";
import { dialogOpen } from "../plays";
import { filesScreen as screen } from "./page";

const meta = {
  title: "Web/Files/Machine access",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/devices/$deviceId",
      files: ["components/Machines.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const MAC_PAGE = `/org/${ORG_ID}/settings/devices/${MAC}`;
const SITE = "/Users/sam/Projects/acme-site";

/** The Devices fixture, with the MacBook as the machine it reports: two folders it lets agents into, its tools. */
const prepare = (api: ApiClient) => mac(api);
const mac = (api: ApiClient, over: Partial<Machine> = {}) => {
  fakeDevicesOf.get(api)?.set(acmeDevices(NOW));
  fakeMachinesOf.get(api)?.pair({
    id: MAC,
    name: "Sam's MacBook Pro",
    os: "darwin",
    access: {
      folders: [
        { path: SITE, agents: [] },
        { path: "/Users/sam/Documents/Invoices", agents: [] },
      ],
      tools: { claude: true, codex: true, commands: true, browser: false },
    },
    ...over,
  });
};

/** The folder's ⋯, brought into sight first: its card is below the window's fold, and the menu opens beside it. */
async function folderMenu() {
  const page = within(document.body);
  const more = await page.findByRole("button", { name: "acme-site actions" }, { timeout: 5000 });
  more.scrollIntoView({ block: "center" });
  await userEvent.click(more);
  await page.findByRole("menu", {}, { timeout: 5000 });
}

/** A folder's ⋯: take it away from every agent. */
export const FolderMenu: StoryObj = screen(MAC_PAGE, {
  state: () => acmeState(),
  prepare,
  play: async () => {
    await folderMenu();
  },
});

/** Taking a folder away: what the agents lose, asked before it goes. */
export const RemoveFolder: StoryObj = screen(MAC_PAGE, {
  state: () => acmeState(),
  prepare,
  play: async () => {
    await folderMenu();
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "Remove for everyone" }, { timeout: 5000 }),
    );
    await dialogOpen(/acme-site/);
  },
});

/** A Linux that blocks the sandbox of Gemini's own commands: what it costs, and the command that allows them. */
export const GeminiHeld: StoryObj = {
  ...screen(MAC_PAGE, {
    state: () => acmeState(),
    prepare: (api) =>
      mac(api, {
        name: "build-01",
        os: "linux",
        geminiHeld: { program: "/home/sam/.agentes-runner/clis/antigravity-*/agy" },
      }),
    play: async () => {
      const command = await within(document.body).findByText(/apparmor_parser/, {}, { timeout: 5000 });
      // Its card, not the line: that would scroll the line itself past its own edge.
      command.closest("section")?.scrollIntoView({ block: "end" });
    },
  }),
  tags: ["long-text"],
};

export const OneAgent: StoryObj = screen(MAC_PAGE, {
  state: () => acmeState(),
  prepare: (api) => {
    prepare(api);
    fakeMachinesOf.get(api)?.patch(MAC, {
      folderPick: true,
      agents: [
        { id: LIA, name: "Lia", handle: "lia" },
        { id: THEO, name: "Theo", handle: "theo" },
      ],
      access: {
        folders: [
          { path: SITE, agents: [LIA, THEO] },
          { path: "/Users/sam/Documents/Invoices", agents: [THEO] },
        ],
        tools: { claude: true, codex: true, commands: true, browser: false },
      },
    });
  },
  play: async () => {
    const page = within(document.body);
    const folders = await page.findByRole("region", { name: "Allowed folders" });
    const select = within(folders).getByRole("combobox");
    select.scrollIntoView({ block: "center" });
    await userEvent.click(select);
    await userEvent.click(await page.findByRole("option", { name: "Lia" }));
    const ask = within(folders).getByRole("button", { name: "Allow a folder" });
    ask.scrollIntoView({ block: "center" });
    await userEvent.hover(ask);
    await page.findByText(
      "The agentes.chat app opens a folder picker on Sam's MacBook Pro, for whoever is there to choose.",
    );
  },
});
