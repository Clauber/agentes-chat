import { describe, expect, test } from "bun:test";
import { type ApiClient, ApiError, type ConnectorDef, type CustomConnectStart } from "@agenteschat/client";
import { CATALOG } from "../../../web/test/fake-api";
import { asked, field, meWithRole, ORG_ID, press, pressable, seedState, show, type, until, words } from "../render";

const { AddressScreen } = await import("../../src/features/connectors/AddressScreen");
const { ConnectFormScreen } = await import("../../src/features/connectors/ConnectForm");
const { notificationHref } = await import("../../src/features/links/logic");

/**
 * A service that lets in only apps it approved, and neither us nor an app on the person's computer: each screen says
 * why and leads with the one way there is, as the web's dialog does (`apps/web/test/connect-refused.test.tsx`).
 */

const META = "https://mcp.facebook.com/ads";
const OTHER = "https://mcp.warehouse-operations.example.com/mcp";
const WHY = "lets in only apps it approved, and agentes.chat isn't one yet.";
const SAID = "invalid_client_metadata";
const metaAds: ConnectorDef = {
  ...(CATALOG.connectors.find((d) => d.id === "linear") as ConnectorDef),
  id: "meta-ads",
  label: "Meta Ads",
  serverUrl: META,
  auth: ["oauth"],
  composioOffers: true,
};

async function at(screen: React.ReactNode, { member = false, unreachable = false, old = false } = {}) {
  const state = seedState({ connections: [] });
  if (member) meWithRole(state, []);
  const tried: { serverUrl: string }[] = [];
  let api: ApiClient | undefined;
  await show(screen, {
    state,
    server: (server) => {
      api = server;
      server.connectors.catalog = async () => ({ ...CATALOG, connectors: [...CATALOG.connectors, metaAds] });
      if (old) {
        server.notifications.askAdmins = async () => {
          throw new ApiError(400, "invalid_request", "messageId", { field: "messageId", issue: "invalid" });
        };
      }
      const { ownClient } = server.customConnectors;
      server.customConnectors = {
        ...server.customConnectors,
        connect: async (orgId, input): Promise<CustomConnectStart> => {
          tried.push(input);
          const { client } = await ownClient(orgId, input.serverUrl);
          return client
            ? { status: "oauth", authorizeUrl: "https://auth.example.com/authorize?state=s", ifRefused: "own_app" }
            : {
                status: "needs_key",
                reason: "not_approved",
                detail: SAID,
                ...(unreachable ? { cimdUnreachable: true as const } : {}),
              };
        },
      };
    },
  });
  return { state, tried, api: api as unknown as ApiClient };
}

/** Meta Ads as the app opens its form, once its server refused us. */
const form = <ConnectFormScreen params={{ def: "meta-ads", why: "not_approved", detail: SAID }} />;

describe("Meta Ads on a server of one's own", () => {
  test("who manages connectors gets the reason and three steps, never the computer, a key or the raw answer", async () => {
    const { state, tried } = await at(form);
    expect(words()).toContain(`Meta Ads ${WHY} Make an app of your own there, once for the whole workspace.`);
    expect(words()).toContain("Create an app at Meta");
    expect(words()).not.toMatch(/computer|API key|invalid_client_metadata/);
    expect(pressable("Connect")).toBeNull();
    expect(pressable("Continue on Meta Ads")).toBeNull();
    await press("Done");
    expect(words()).toContain("https://chat.example.com/api/app/connectors/oauth/callback");
    await press("Done");
    await press("Continue on Meta Ads");
    expect(words()).toContain("Paste the App ID to continue.");
    expect(tried).toEqual([]);
    await type("Paste the App ID", "1234567890");
    await press("Continue on Meta Ads");
    await until(() => expect(tried).toHaveLength(1));
    expect(asked(state, "customConnectors.setOwnClient")[0]?.[1]).toMatchObject({
      serverUrl: META,
      clientId: "1234567890",
    });
    // Its page closed without connecting: what to check, in place.
    await until(() => expect(words()).toContain("If its page showed an error, check the address and the ID"));
  });

  test("the advanced settings keep the rest: the secret, the scopes, Composio, the server's words", async () => {
    await at(form);
    await press("Advanced settings");
    expect(words()).toContain("Client secret");
    expect(words()).toContain("Scopes");
    expect(words()).toContain("Composio connects Meta Ads with no app to make.");
    expect(words()).toContain(`The server answered: ${SAID}`);
    expect(pressable("API key")).toBeNull();
    expect(pressable("Automatic")).toBeNull();
  });

  test("who doesn't manage connectors asks an admin for it, with nothing else to press", async () => {
    const { state } = await at(form, { member: true });
    expect(words()).toContain(`Meta Ads ${WHY} An admin can connect it with an app of the workspace's own.`);
    expect(words()).not.toMatch(/API key|Composio|invalid_client_metadata|Advanced settings|Create an app/);
    await press("Ask an admin");
    expect(asked(state, "notifications.askAdmins")).toEqual([[ORG_ID, { what: "connector", connector: "meta-ads" }]]);
  });
});

describe("any other server by its address", () => {
  const address = <AddressScreen initialUrl={OTHER} personal={false} />;

  test("who manages connectors gets the steps in general words, and a key under the advanced settings", async () => {
    await at(address);
    await press("Connect");
    expect(words()).toContain(`mcp.warehouse-operations.example.com ${WHY}`);
    expect(words()).toContain("Create an app at mcp.warehouse-operations.example.com");
    expect(words()).not.toMatch(/through the computer|invalid_client_metadata/);
    await press("Advanced settings");
    expect(pressable("API key")).toBeTruthy();
    expect(pressable("Automatic")).toBeNull();
  });

  test("anyone else asks an admin by the address, with a key as the quiet way", async () => {
    const { state } = await at(address, { member: true });
    await press("Connect");
    await press("Ask an admin");
    expect(asked(state, "notifications.askAdmins")).toEqual([[ORG_ID, { what: "connector", connector: OTHER }]]);
    await press("Connect with an API key");
    expect(pressable("Connect")).toBeTruthy();
    // Without a key after all: the same line folds it away.
    await press("Connect with an API key");
    expect(pressable("Connect")).toBeNull();
    expect(words()).toContain("Ask an admin");
  });

  test("the key shows for them with the advanced settings opened before the refusal too", async () => {
    await at(address, { member: true });
    await press("Advanced settings");
    await press("Connect");
    await press("Connect with an API key");
    expect(pressable("Paste")).toBeTruthy();
  });

  test("this server's address isn't public: said, with the steps in sight for who manages connectors", async () => {
    await at(address, { unreachable: true });
    await press("Connect");
    expect(words()).toContain("this server's address isn't public https");
    expect(words()).toContain("Create an app at mcp.warehouse-operations.example.com");
    await press("Advanced settings");
    expect(words().split("Create an app at").length).toBe(2);
  });

  test("its request headers show with the key, the one way in that carries them", async () => {
    await at(address);
    await press("Connect");
    await press("Advanced settings");
    expect(words()).not.toContain("Request headers");
    await press("API key");
    expect(words()).toContain("Request headers");
  });

  test("a server from before the ask by service is said to need an update", async () => {
    await at(address, { member: true, old: true });
    await press("Connect");
    await press("Ask an admin");
    await until(() => expect(words()).toContain("needs an update to work with this app."));
  });

  test("the key is called what it is until there is an address, then after its server", async () => {
    await at(<AddressScreen initialUrl="" personal={false} />);
    await press("Advanced settings");
    await press("API key");
    expect(field("API key")).toBeTruthy();
    await type("Address", OTHER);
    expect(field("mcp.warehouse-operations.example.com key")).toBeTruthy();
  });

  test("Meta's address typed by hand gets Meta's own steps", async () => {
    await at(<AddressScreen initialUrl={META} personal={false} />);
    await press("Connect");
    expect(words()).toContain("Create an app at Meta");
  });
});

test("an admin's inbox row opens the service asked for, or the form with the server's address", () => {
  const row = (connector: string) =>
    notificationHref({ kind: "admin_ask", source: { connector }, latest: { reason: "connector" } });
  expect(row("meta-ads")).toBe("/connectors/service/meta-ads");
  expect(row(OTHER)).toBe(`/connectors/address?url=${encodeURIComponent(OTHER)}`);
});
