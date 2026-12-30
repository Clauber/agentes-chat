import { type ApiClient, ApiError, type ConnectorDef } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/AI accounts/Connect with a key",
  parameters: { covers: { files: ["components/ConnectFlow.tsx"] } },
} satisfies Meta;
export default meta;

const STORE = `/org/${ORG_ID}/settings/connectors?apps=store`;

/** Airtable, which asks for a key, answering any key with `code`. */
const tryingAKey = (code: string, said: RegExp): StoryObj =>
  screen(`${STORE}&app=airtable`, {
    prepare: async (api: ApiClient) => {
      const { connectors, ...catalog } = await api.connectors.catalog();
      const linear = connectors.find((c) => c.id === "linear") as ConnectorDef;
      const airtable: ConnectorDef = {
        ...linear,
        id: "airtable",
        label: "Airtable",
        category: "docs",
        description: "Airtable bases, tables and records.",
        serverUrl: "https://mcp.airtable.com/mcp",
        iconUrl: "/connectors/airtable.svg",
        brandColor: null,
      };
      api.connectors.catalog = async () => ({ ...catalog, connectors: [...connectors, airtable] });
      api.customConnectors.connect = async (_orgId, input) => {
        if (input.apiKey) throw new ApiError(400, code, "refused");
        return { status: "needs_key" };
      };
    },
    play: async () => {
      const page = within(document.body);
      await userEvent.click(await page.findByRole("button", { name: "Connect Airtable" }, { timeout: 5000 }));
      const dialog = within(await page.findByRole("dialog", { name: "Airtable" }, { timeout: 5000 }));
      await userEvent.type(await dialog.findByLabelText("API key", {}, { timeout: 5000 }), "pat_made_up_key");
      await userEvent.click(dialog.getByRole("button", { name: "Connect" }));
      await dialog.findByText(said, {}, { timeout: 5000 });
    },
  });

/** The service refused the key: said under it, over the link to where its keys are made. */
export const KeyRefused: StoryObj = tryingAKey("connector.key_refused", /wasn't accepted/);

/** The service didn't answer: the key wasn't refused, and stays to try again. */
export const KeyNotChecked: StoryObj = tryingAKey("connector.busy", /couldn't be checked/);
