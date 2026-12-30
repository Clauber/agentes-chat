import { describe, expect, test } from "bun:test";
import { catalogConnector, catalogFor, composioToolkitUrl, connectorListing, connectorsInReview } from "../src";

const apps = { "meta-ads": { clientId: "app", clientSecret: "secret" } };

describe("connectors in review", () => {
  test("Meta Ads waits for Meta's review on the Cloud only", () => {
    expect(connectorsInReview(apps, true)).toEqual(["meta-ads"]);
    expect(connectorsInReview(apps, true, true)).toEqual([]);
    expect(connectorsInReview(apps, false)).toEqual([]);
    expect(connectorsInReview({}, true)).toEqual([]);
  });

  test("a connector in review connects through Composio where this server has it, else it is coming soon", () => {
    const composio = {} as never;
    const meta = (server: { inReview?: string[]; composio?: never }) => {
      const found = connectorListing({ oauthApps: apps, ...server }).filter((e) => e.id === "meta-ads");
      expect(found).toHaveLength(1);
      return found[0];
    };
    expect(meta({ inReview: ["meta-ads"] })).toMatchObject({ kind: "catalog", available: false, soon: true });
    // As on a server with no Meta app of its own, plus the tools of a connection made with that app.
    const alone = connectorListing({ oauthApps: {}, composio }).find((e) => e.id === "meta-ads");
    expect(alone?.tools).toEqual([]);
    expect(meta({ inReview: ["meta-ads"], composio })).toEqual({ ...alone, tools: meta({ composio })?.tools } as never);
    expect(meta({ composio })?.tools.length).toBeGreaterThan(0);
    expect(meta({ inReview: ["meta-ads"], composio })).toMatchObject({
      available: true,
      soon: false,
      via: "composio",
      serverUrl: composioToolkitUrl("metaads"),
    });
    // Approved: this server's own app, Composio or not.
    expect(meta({ composio })).toMatchObject({ kind: "catalog", available: true, soon: false });
    expect(meta({ composio })?.via).toBeUndefined();
    // What an agent offers a Connect card for.
    expect(catalogConnector("Facebook Ads", { oauthApps: apps, inReview: ["meta-ads"], composio })).toMatchObject({
      id: "meta-ads",
      available: true,
      soon: false,
    });
  });

  test("whoever shows the app to its vendor sees the server's own app; everyone else sees what they saw", () => {
    const server = { oauthApps: apps, inReview: ["meta-ads"], composio: {} as never, reviewers: ["reviewer"] };
    const meta = (userId: string) => connectorListing(catalogFor(server, userId)).find((e) => e.id === "meta-ads");
    expect(meta("reviewer")).toMatchObject({ kind: "catalog", available: true, soon: false });
    expect(meta("reviewer")?.via).toBeUndefined();
    expect(meta("someone-else")).toMatchObject({ kind: "remote_mcp", via: "composio" });
    expect(catalogFor({ ...server, reviewers: undefined }, "reviewer").inReview).toEqual(["meta-ads"]);
  });
});
