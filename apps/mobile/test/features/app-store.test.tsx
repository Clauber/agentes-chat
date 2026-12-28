import { expect, test } from "bun:test";
import type { ApiClient, ConnectorDef, CustomServer } from "@agenteschat/client";
import { controls, type FakeState, meWithRole, phone, press, seedState, show, type, words } from "../render";

const { AppStoreScreen } = await import("../../src/features/connectors/AppStoreScreen");

const ASK = "What do you want to connect?";

/** A server of the workspace's own, by its address, which has to be signed in again. */
const helpdesk: CustomServer = {
  id: "s-help",
  serverUrl: "https://helpdesk.example.com/mcp",
  label: "Helpdesk",
  authType: "oauth",
  status: "needs_reconnect",
  tools: [],
  reviewedAt: "2026-10-23T12:00:00.000Z",
  createdAt: "2026-10-23T12:00:00.000Z",
};

const withHelpdesk = (api: ApiClient) => {
  api.customConnectors = { ...api.customConnectors, list: async () => [helpdesk] };
};

/** I hold no role, and what everyone may do doesn't take managing apps. */
function managesNoApps(): FakeState {
  const state = seedState();
  meWithRole(state, []);
  for (const role of state.roles ?? [])
    role.permissions = role.permissions.filter((key) => key !== "manage_connectors");
  return state;
}

test("what is connected opens its connection, and what waits for me stands first and says what for", async () => {
  await show(<AppStoreScreen />, { server: withHelpdesk });
  const names = controls();
  const waits = names.findIndex((name) => name.startsWith("Helpdesk, Needs reconnecting"));
  expect(waits).toBeGreaterThan(-1);
  expect(waits).toBeLessThan(names.indexOf("GitHub, connected"));
  expect(words()).toContain("Reconnect");
  await press(/^Helpdesk/);
  expect(phone.opened.at(-1)).toBe("/connectors/s-help");
  await press("GitHub, connected");
  expect(phone.opened.at(-1)).toBe("/connectors/conn-gh");
});

test("the glass finds an app by what it does, what is connected by its name here, and the server at an address", async () => {
  await show(<AppStoreScreen />, { server: withHelpdesk });
  await press(ASK);
  await type(ASK, "payments");
  await press(/^Stripe/);
  expect(phone.opened.at(-1)).toBe("/connectors/service/stripe");
  await type(ASK, "helpdesk");
  await press(/^Helpdesk/);
  expect(phone.opened.at(-1)).toBe("/connectors/s-help");
  await type(ASK, "https://mcp.example.com/mcp");
  await press(/^Connect by address\. https/);
  expect(phone.opened.at(-1)).toBe(`/connectors/address?url=${encodeURIComponent("https://mcp.example.com/mcp")}`);
});

test("who doesn't manage apps connects their own, and doesn't take the team's for theirs", async () => {
  await show(<AppStoreScreen />, { state: managesNoApps() });
  expect(controls().filter((name) => name.startsWith("GitHub, connected"))).toEqual([]);
  await press(ASK);
  await type(ASK, "stripe");
  await press(/^Stripe/);
  expect(phone.opened.at(-1)).toBe("/connectors/service/stripe?personal=1");
});

test("a category leads to all of it once it has more than stands on its shelf", async () => {
  await show(<AppStoreScreen />, {
    server: (api) => {
      const { catalog } = api.connectors;
      api.connectors.catalog = async () => {
        const read = await catalog();
        const [linear] = read.connectors.filter((d) => d.id === "linear") as [ConnectorDef];
        const more = Array.from({ length: 9 }, (_, i) => ({
          ...linear,
          id: `forge-${i}`,
          label: `Forge ${i}`,
          category: "dev" as const,
          serverUrl: `https://forge-${i}.example.com/mcp`,
        }));
        return { ...read, connectors: [...read.connectors, ...more] };
      };
    },
  });
  expect(controls()).not.toContain("Product, See all");
  await press("Development, See all");
  expect(phone.opened.at(-1)).toBe("/connectors/category?c=dev");
});

test("while the workspace is being deleted nothing new connects, and what is connected still opens", async () => {
  const state = seedState();
  const [org] = state.me?.organizations ?? [];
  if (!org) throw new Error("the seed has a workspace");
  org.deletion = { dueAt: null, requestedAt: null, requestedBy: null };
  await show(<AppStoreScreen />, { state });
  expect(controls()).not.toContain("Connect by address");
  expect(controls().filter((name) => name.startsWith("Stripe"))).toEqual([expect.stringMatching(/\(off\)$/)]);
  await press("GitHub, connected");
  expect(phone.opened.at(-1)).toBe("/connectors/conn-gh");
});
