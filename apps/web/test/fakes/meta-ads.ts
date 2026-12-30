import type { ApiClient, ConnectionResource, ConnectionResources, ConnectorDef } from "@agenteschat/client";
import type { FakeState } from "../fake-api";

export const META_ADS_CONNECTION = "conn-meta";

const account = (n: number, name: string, owner: string | null): ConnectionResource => ({
  id: `act_${(1_000_000_000_000 + n * 7_919).toString()}`,
  name,
  owner,
});
const page = (n: number, name: string): ConnectionResource => ({
  id: (200_000_000_000 + n * 104_729).toString(),
  name,
  owner: null,
});

/** What a sign-in shares, everything on. */
export const sharedByMeta = (
  adAccounts: ConnectionResource[] | null,
  pages: ConnectionResource[] | null,
): ConnectionResources => ({ adAccounts: { items: adAccounts, chosen: null }, pages: { items: pages, chosen: null } });

/** An agency's clients: two ad accounts of two businesses, three Pages. */
export const twoClients = () =>
  sharedByMeta(
    [account(1, "Acme Coffee", "Acme Ltd"), account(2, "Harbor Books", "Harbor Books Inc")],
    [page(1, "Acme Coffee"), page(2, "Harbor Books"), page(3, "Harbor Books Kids")],
  );

/** The same agency, its agents on one client alone. */
export const oneClientOn = () => {
  const shared = twoClients();
  for (const list of [shared.adAccounts, shared.pages]) list.chosen = [list.items?.[1]?.id ?? ""];
  return shared;
};

export const oneAccount = () => sharedByMeta([account(1, "Acme Coffee", "Acme Ltd")], []);

/** 200 ad accounts, names nothing breaks, one in another script, one of a person's own. */
export const manyAccounts = () =>
  sharedByMeta(
    [
      account(1, "Subscriptions and loyalty programme of the northern region, spring and summer campaigns", "Acme Ltd"),
      account(2, "acme_coffee_performance_marketing_international_2026_always_on_retargeting", null),
      account(
        3,
        "コーヒー専門店の広告アカウント",
        "Acme Coffee Roasters and Bakeries of the Northern Coast Holding Ltd",
      ),
      ...Array.from({ length: 197 }, (_, i) => account(i + 4, `Store ${i + 4}`, "Acme Ltd")),
    ],
    [page(1, "A"), page(2, "Acme Coffee")],
  );

/** The team's own Meta Ads connection, signed in (ADR 0170), and what its sign-in shares. */
export function connectMetaAds(state: FakeState, shared: ConnectionResources = twoClients()) {
  state.connections.push({
    id: META_ADS_CONNECTION,
    connector: "meta-ads",
    label: "Meta Ads",
    serverUrl: "https://graph.facebook.com/",
    authType: "oauth",
    accountLabel: "Acme Ltd",
    tokenExpiresAt: null,
    createdAt: "2026-12-01T12:00:00.000Z",
    revokedAt: null,
  });
  state.connectionResources = { [META_ADS_CONNECTION]: shared };
  return state;
}

/** Our own Meta Ads in the server's catalog. */
export function listMetaAds(api: ApiClient) {
  const { catalog } = api.connectors;
  api.connectors.catalog = async () => {
    const all = await catalog();
    const metaAds: ConnectorDef = {
      id: "meta-ads",
      label: "Meta Ads",
      category: "marketing",
      kind: "catalog",
      description: "Meta (Facebook and Instagram) ad campaigns and results.",
      auth: ["oauth"],
      oauthConfigured: true,
      available: true,
      serverUrl: "https://graph.facebook.com/",
      iconUrl: "/connectors/meta.svg",
      brandColor: "#0467DF",
      scopes: [
        { id: "meta-ads:ads.read", label: "Read ads", description: "List campaigns and results.", sensitive: false },
        {
          id: "meta-ads:pages.read",
          label: "Read Pages",
          description: "List Pages and their posts.",
          sensitive: false,
        },
      ],
      tools: [
        { name: "list_campaigns", scope: "meta-ads:ads.read", sensitive: false },
        { name: "list_page_posts", scope: "meta-ads:pages.read", sensitive: false },
      ],
    };
    return { ...all, connectors: [...all.connectors, metaAds] };
  };
}
