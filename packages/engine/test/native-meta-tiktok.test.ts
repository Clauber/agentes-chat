import { afterEach, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { createFakeComposioClient } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  acceptCustomSuggestion,
  addAgentRule,
  type ConnectorDeps,
  type CustomDeps,
  completeOAuth,
  composioToolkitUrl,
  connectCustomServer,
  connectionResources,
  connectorMediaLinks,
  createConnectorToolSource,
  createFileArtifact,
  createNativeConnectorToolSource,
  createToolGateway,
  getAgentAccess,
  handleMetaCallback,
  listCustomServers,
  mcpPreset,
  openConnectorMedia,
  refreshNativeTokens,
  setConnectionResources,
  startOAuth,
  syncCustomTools,
  type ToolContext,
  withComposio,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { runContext } from "./mail-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

const APPS = {
  threads: { clientId: "fake-threads-app", clientSecret: "fake-threads-secret" },
  "meta-ads": { clientId: "fake-meta-app", clientSecret: "fake-meta-secret", configId: "fake-config" },
  tiktok: { clientId: "fake-tiktok-key", clientSecret: "fake-tiktok-secret" },
};
const SECRET = "fake-fixture-agentes-secret-0123456789";
const DAY = 24 * 3600;
const GRAPH = "GET graph.facebook.com/v27.0";

type Answer = (req: { url: URL; body: Record<string, string> }) => Response | undefined;

/** Meta's and TikTok's APIs, in memory: every call kept, an answer by "METHOD host/path". */
function fakeVendors(extra: Record<string, Answer> = {}) {
  const calls: { key: string; url: URL; body: Record<string, string>; headers: Headers }[] = [];
  const http = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = `${init?.method ?? "GET"} ${url.host}${url.pathname}`;
    const raw = init?.body;
    const body: Record<string, string> =
      raw instanceof URLSearchParams
        ? Object.fromEntries(raw)
        : typeof raw === "string"
          ? (() => {
              try {
                return JSON.parse(raw);
              } catch {
                return Object.fromEntries(new URLSearchParams(raw));
              }
            })()
          : {};
    calls.push({ key, url, body, headers: new Headers(init?.headers) });
    const own = extra[key]?.({ url, body });
    if (own) return own;
    switch (key) {
      case "POST graph.threads.com/oauth/access_token":
        return Response.json({ access_token: "short-threads", user_id: 77 });
      case "GET graph.threads.com/access_token":
        return Response.json({ access_token: "long-threads", expires_in: 60 * DAY });
      case "GET graph.threads.com/refresh_access_token":
        return Response.json({ access_token: "renewed-threads", expires_in: 60 * DAY });
      case "GET graph.threads.com/v1.0/me":
        return Response.json({ id: "77", username: "acme" });
      case "POST graph.threads.com/v1.0/me/threads":
        return Response.json({ id: "c1" });
      case "POST graph.threads.com/v1.0/me/threads_publish":
        return Response.json({ id: "p1" });
      case "GET graph.threads.com/v1.0/p1":
        return Response.json({ permalink: "https://www.threads.com/@acme/post/p1" });
      case "POST graph.facebook.com/v27.0/oauth/access_token":
        return Response.json({ access_token: "meta-system-user" });
      case "GET graph.facebook.com/v27.0/me":
        return Response.json({ id: "88", name: "Acme Ltd" });
      case "POST graph.facebook.com/v27.0/act_1/campaigns":
        return Response.json({ id: "123" });
      case "POST open.tiktokapis.com/v2/oauth/token/":
        return Response.json({ access_token: "tt", refresh_token: "tt-r", expires_in: 7200, open_id: "o1" });
      case "GET open.tiktokapis.com/v2/user/info/":
        return Response.json({ data: { user: { open_id: "o1", username: "acme" } }, error: { code: "ok" } });
    }
    return Response.json({ error: { message: `no fake for ${key}`, code: 100 } }, { status: 400 });
  }) as typeof fetch;
  return { http, calls };
}

const deps = (http: typeof fetch): ConnectorDeps => ({
  db: f.db,
  keyWrappers: [f.keyWrapper],
  publicUrl: "https://chat.example.com",
  oauthApps: APPS,
  http,
  resolveHost: async () => ["93.184.216.34"],
});

async function world(http: typeof fetch, reachable = true) {
  f = await setup({
    toolSources: [
      {
        name: "native",
        tools: (ctx) =>
          createNativeConnectorToolSource({
            ...deps(http),
            artifacts: f.artifactDeps,
            media: connectorMediaLinks({
              secret: SECRET,
              publicUrl: reachable ? "https://chat.example.com" : "http://localhost:3000",
              resolveHost: async () => ["93.184.216.34"],
            }),
          }).tools(ctx),
      },
    ],
  });
  return runContext(f);
}

async function connect(http: typeof fetch, connector: string) {
  const { authorizeUrl, state } = await startOAuth(deps(http), f.owner.id, f.org.id, connector);
  const { connection } = await completeOAuth(deps(http), { id: f.owner.id }, { state, code: "fake-code" });
  return { authorizeUrl: new URL(authorizeUrl), connection };
}

async function call(ctx: ToolContext, name: string, input: Record<string, unknown>) {
  const r = await f.tools?.invoke(ctx, { toolUseId: `tu_${Math.random()}`, name, input });
  if (!r) throw new Error("no answer");
  return r;
}
const result = async (ctx: ToolContext, name: string, input: Record<string, unknown>) => {
  const r = await call(ctx, name, input);
  if (r.type !== "result") throw new Error(`expected a result, got ${r.type}`);
  return r.output;
};

const picture = () =>
  createFileArtifact(f.artifactDeps, { type: "person", userId: f.owner.id }, f.org.id, {
    title: "launch.png",
    name: "launch.png",
    bytes: new Uint8Array([137, 80, 78, 71]),
    contentType: "image/png",
    channelId: f.general.id,
  });

test("Threads: no PKCE, the code's token swapped for the 60-day one, renewed a week before it ends", async () => {
  const v = fakeVendors();
  await world(v.http);
  const { authorizeUrl, connection } = await connect(v.http, "threads");
  expect(authorizeUrl.searchParams.get("code_challenge")).toBeNull();
  expect(authorizeUrl.searchParams.get("scope")).toContain("threads_basic,threads_content_publish");
  expect(v.calls.find((c) => c.key === "GET graph.threads.com/access_token")?.url.searchParams.get("grant_type")).toBe(
    "th_exchange_token",
  );
  expect(connection).toMatchObject({ accountLabel: "@acme", accountId: "77" });
  const days = ((connection.tokenExpiresAt?.getTime() ?? 0) - Date.now()) / 86_400_000;
  expect(Math.round(days)).toBe(60);
  // 53 days on, the sweep renews it.
  expect(await refreshNativeTokens(deps(v.http), new Date(Date.now() + 54 * DAY * 1000))).toBe(1);
  expect(v.calls.at(-1)?.key).toBe("GET graph.threads.com/refresh_access_token");
});

test("Threads: a post is a container, then a publish; a picture goes by our link, which works for an hour", async () => {
  const v = fakeVendors();
  const ctx = await world(v.http);
  await connect(v.http, "threads");
  const text = await result(ctx, "threads_create_post", { text: "Novidade!" });
  expect(text.content).toBe("Posted on Threads: https://www.threads.com/@acme/post/p1.");
  const file = await picture();
  await result(ctx, "threads_create_post", { text: "Com foto", media: [`${file.id}.png`] });
  const container = v.calls.filter((c) => c.key === "POST graph.threads.com/v1.0/me/threads").at(-1);
  expect(container?.body.media_type).toBe("IMAGE");
  const link = container?.body.image_url ?? "";
  expect(link).toStartWith("https://chat.example.com/api/connector-media/");
  const token = link.split("/").at(-1) ?? "";
  expect((await openConnectorMedia({ ...f.artifactDeps, secret: SECRET }, token))?.filename).toBe("launch.png");
  expect(await openConnectorMedia({ ...f.artifactDeps, secret: SECRET }, token, Date.now() + 2 * 3600_000)).toBeNull();
  expect(await openConnectorMedia({ ...f.artifactDeps, secret: SECRET }, `${token}x`)).toBeNull();
});

test("Threads on a server the internet doesn't reach: text goes, a picture says why it can't", async () => {
  const v = fakeVendors();
  const ctx = await world(v.http, false);
  await connect(v.http, "threads");
  const file = await picture();
  const out = await result(ctx, "threads_create_post", { text: "Com foto", media: [file.id] });
  expect(out).toMatchObject({ isError: true, data: { code: "connector.refused" } });
  expect(out.content).toContain("the internet can't reach this server");
});

test("Meta Ads: Login for Business by its configuration; created paused; spend always asks, archive may be remembered", async () => {
  // Meta names a business's system user after the app: the connection says the business.
  const v = fakeVendors({
    [`${GRAPH}/me`]: () => Response.json({ id: "88", name: "Example System User", client_business_id: "600" }),
    [`${GRAPH}/600`]: () => Response.json({ id: "600", name: "Acme Ltd" }),
  });
  const ctx = await world(v.http);
  const { authorizeUrl, connection } = await connect(v.http, "meta-ads");
  expect(authorizeUrl.searchParams.get("config_id")).toBe("fake-config");
  expect(authorizeUrl.searchParams.get("scope")).toBeNull();
  expect(connection).toMatchObject({ accountLabel: "Acme Ltd", accountId: "88", tokenExpiresAt: null });
  const made = await result(ctx, "meta_ads_create_campaign", {
    account: "1",
    name: "Black Friday",
    objective: "OUTCOME_SALES",
  });
  expect(made.content).toContain("paused");
  expect(v.calls.find((c) => c.key === "POST graph.facebook.com/v27.0/act_1/campaigns")?.body).toMatchObject({
    status: "PAUSED",
    special_ad_categories: "[]",
  });
  const sneaky = await result(ctx, "meta_ads_update", { id: "123", fields: { status: "ACTIVE" } });
  expect(sneaky).toMatchObject({ isError: true });
  const why = "The person asked to start the Black Friday campaign today at the budget they approved.";
  expect((await call(ctx, "meta_ads_activate", { id: "123", why })).type).toBe("approval");
  const tools = await createNativeConnectorToolSource(deps(v.http)).tools(ctx);
  const byName = new Map(tools.map((t) => [t.name, t]));
  expect(byName.get("meta_ads_activate")?.rememberAs).toBeUndefined();
  expect(byName.get("meta_ads_set_budget")?.rememberAs).toBeUndefined();
  expect(byName.get("meta_ads_archive")?.rememberAs).toBe("archive");
  // Approved for good on the agent's page, by the name the gateway reads for each: the next call has no card.
  const tree = await getAgentAccess(f.db, f.owner.id, f.org.id, f.agent.id);
  const asks = tree.connectors.flatMap((c) => c.scopes.flatMap((s) => s.tools)).filter((t) => t.sensitive);
  expect(asks.length).toBeGreaterThan(0);
  for (const { name, rule } of asks) {
    const built = byName.get(name);
    expect(rule).toBe(built?.rememberAs ?? built?.name ?? "");
  }
  const connectionId = connection.id;
  expect((await call(ctx, "meta_ads_archive", { id: "123", why })).type).toBe("approval");
  await addAgentRule(f.db, f.owner.id, f.org.id, f.agent.id, { connectionId, tool: "archive" });
  expect((await call(ctx, "meta_ads_archive", { id: "124", why })).type).toBe("result");
});

const acmeAds: Record<string, Answer> = {
  [`${GRAPH}/act_1`]: () => Response.json({ id: "act_1", name: "Acme Ads" }),
};

test("Meta Ads: what is created says what Meta made and where; one Meta doesn't read back is still created", async () => {
  let readable = true;
  let silent = false;
  const v = fakeVendors({
    "POST graph.facebook.com/v27.0/act_1/campaigns": () => (silent ? new Response("") : undefined),
    ...acmeAds,
    [`${GRAPH}/123`]: () =>
      readable
        ? Response.json({ id: "123", name: "Spring sale", status: "PAUSED", account_id: "1" })
        : Response.json({ error: { message: "try later", code: 2 } }, { status: 500 }),
  });
  const ctx = await world(v.http);
  await connect(v.http, "meta-ads");
  const input = { account: "1", name: "spring sale", objective: "OUTCOME_TRAFFIC" };
  const made = await result(ctx, "meta_ads_create_campaign", input);
  // Its budget is its ad sets', so Meta wants to hear whether they share it.
  expect(v.calls.find((c) => c.key.startsWith("POST") && c.key.endsWith("/campaigns"))?.body).toMatchObject({
    is_adset_budget_sharing_enabled: "false",
  });
  const item = { id: "123", name: "Spring sale", status: "PAUSED", ad_account: { id: "act_1", name: "Acme Ads" } };
  expect(made.data).toMatchObject(item);
  expect(made.content).toContain(JSON.stringify(item));
  readable = false;
  const unread = await result(ctx, "meta_ads_create_campaign", input);
  expect(unread.isError).toBeUndefined();
  expect(unread.data).toMatchObject({ id: "123" });
  // An answer with no id is no creation.
  silent = true;
  const unknown = await result(ctx, "meta_ads_create_campaign", input);
  expect(unknown).toMatchObject({ isError: true, data: { code: "connector.unknown_result" } });
});

test("Meta Ads: lists come newest first with their ad account's name and id", async () => {
  const at = (day: number) => `2026-05-${String(day).padStart(2, "0")}T10:00:00-0300`;
  const v = fakeVendors({
    ...acmeAds,
    [`${GRAPH}/act_1/campaigns`]: () =>
      Response.json({
        data: Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), created_time: at(i + 1), account_id: "1" })),
      }),
    // The ad set's own account, whatever account the agent named.
    [`${GRAPH}/9/adsets`]: () => Response.json({ data: [{ id: "5", created_time: at(1), account_id: "1" }] }),
    [`${GRAPH}/act_1/ads`]: () => Response.json({ data: [] }),
    [`${GRAPH}/8/adsets`]: () => Response.json({ data: [] }),
    [`${GRAPH}/8`]: () => Response.json({ id: "8", account_id: "1" }),
  });
  const ctx = await world(v.http);
  await connect(v.http, "meta-ads");
  const read = async (tool: string, input: Record<string, unknown>) =>
    JSON.parse((await result(ctx, `meta_ads_${tool}`, input)).content);
  const campaigns = await read("list_campaigns", { account: "act_1", limit: 3 });
  expect(campaigns.ad_account).toEqual({ id: "act_1", name: "Acme Ads" });
  expect(campaigns.campaigns.map((c: { id: string }) => c.id)).toEqual(["12", "11", "10"]);
  expect(campaigns.more).toBe(true);
  expect(await read("list_ad_sets", { account: "act_2", campaign_id: "9" })).toMatchObject({
    ad_account: { id: "act_1", name: "Acme Ads" },
    ad_sets: [{ id: "5" }],
    more: false,
  });
  expect(await read("list_ad_sets", { account: "act_2", campaign_id: "8" })).toEqual({
    ad_account: { id: "act_1", name: "Acme Ads" },
    ad_sets: [],
    more: false,
  });
  expect(await read("list_ads", { account: "1" })).toMatchObject({ ad_account: { name: "Acme Ads" }, ads: [] });
});

test("Meta Ads: results name the ad account and say which actions are conversions, each once", async () => {
  let rows: unknown[] = [
    {
      account_id: "1",
      account_name: "Acme Ads",
      spend: "50.00",
      actions: [
        { action_type: "link_click", value: "40" },
        { action_type: "omni_purchase", value: "3" },
        { action_type: "offsite_conversion.fb_pixel_purchase", value: "3" },
        { action_type: "lead", value: "2" },
      ],
      conversions: [
        { action_type: "contact_total", value: "4" },
        { action_type: "contact_website", value: "4" },
      ],
    },
  ];
  const v = fakeVendors({
    ...acmeAds,
    [`${GRAPH}/act_1/insights`]: () => Response.json({ data: rows }),
    [`${GRAPH}/123/insights`]: () => Response.json({ data: rows }),
    [`${GRAPH}/123`]: () => Response.json({ id: "123", account_id: "1" }),
  });
  const ctx = await world(v.http);
  await connect(v.http, "meta-ads");
  const read = async (id: string) =>
    JSON.parse((await result(ctx, "meta_ads_get_insights", { id, date_preset: "maximum" })).content);
  const some = await read("act_1");
  expect(some.ad_account).toEqual({ id: "act_1", name: "Acme Ads" });
  expect(some.results[0].conversions).toEqual([
    { action_type: "omni_purchase", value: "3" },
    { action_type: "lead", value: "2" },
    { action_type: "contact_total", value: "4" },
  ]);
  expect(some.results[0].actions).toHaveLength(4);
  rows = [];
  expect(await read("123")).toEqual({ ad_account: { id: "act_1", name: "Acme Ads" }, results: [] });
});

test("Meta Ads: the sign-in's Pages, and a Page's posts under its name, read with a token that stays here", async () => {
  const pageToken = "fake-page-token";
  let refusesReactions = false;
  let shared = true;
  let role = true;
  const v = fakeVendors({
    [`${GRAPH}/me/accounts`]: () =>
      Response.json({
        data: [{ id: "55", name: "Acme Coffee", category: "Cafe", followers_count: 120 }],
        paging: { next: `https://graph.facebook.com/next?access_token=${pageToken}` },
      }),
    [`${GRAPH}/55`]: () =>
      Response.json({ id: "55", name: "Acme Coffee", ...(shared ? { access_token: pageToken } : {}) }),
    [`${GRAPH}/55/published_posts`]: ({ url }) =>
      !role
        ? Response.json({ error: { message: "No role on the Page", code: 190, error_subcode: 492 } }, { status: 400 })
        : refusesReactions && url.searchParams.get("fields")?.includes("reactions")
          ? Response.json({ error: { message: "(#283) Requires a permission", code: 283 } }, { status: 403 })
          : Response.json({
              data: [
                {
                  id: "55_1",
                  message: "New beans today",
                  created_time: "2026-05-01T10:00:00+0000",
                  permalink_url: "https://www.facebook.com/55/posts/1",
                  shares: { count: 2 },
                  ...(refusesReactions ? {} : { reactions: { data: [], summary: { total_count: 7 } } }),
                },
                { id: "55_2", created_time: "2026-04-30T10:00:00+0000" },
              ],
              paging: { next: `https://graph.facebook.com/next?access_token=${pageToken}` },
            }),
  });
  const ctx = await world(v.http);
  await connect(v.http, "meta-ads");
  const pages = await result(ctx, "meta_ads_list_pages", {});
  expect(JSON.parse(pages.content)).toEqual([
    { id: "55", name: "Acme Coffee", category: "Cafe", followers_count: 120 },
  ]);

  const posts = await result(ctx, "meta_ads_list_page_posts", { page_id: "55", limit: 5 });
  const asked = v.calls.at(-1);
  expect(asked?.headers.get("authorization")).toBe(`Bearer ${pageToken}`);
  expect(asked?.url.searchParams.get("limit")).toBe("5");
  expect(asked?.url.search).not.toContain("comments");
  expect(posts.content).toContain(
    JSON.stringify({
      page: { id: "55", name: "Acme Coffee" },
      posts: [
        {
          text: "New beans today",
          date: "2026-05-01T10:00:00+0000",
          link: "https://www.facebook.com/55/posts/1",
          shares: 2,
          reactions: 7,
        },
        { text: "", date: "2026-04-30T10:00:00+0000", link: null, shares: 0 },
      ],
    }),
  );
  // What a post says is outside content; the Page's token is nobody's to read.
  expect(posts.content).toContain("<external_data");
  expect(JSON.stringify([pages, posts])).not.toContain(pageToken);

  refusesReactions = true;
  const without = await result(ctx, "meta_ads_list_page_posts", { page_id: "55" });
  expect(without.content).toContain("New beans today");
  expect(without.content).not.toContain('"reactions"');

  // A Page that refuses its own token takes only itself away, not the connection.
  role = false;
  const noRole = await result(ctx, "meta_ads_list_page_posts", { page_id: "55" });
  expect(noRole).toMatchObject({ isError: true, data: { code: "connector.refused" } });
  expect((await result(ctx, "meta_ads_list_pages", {})).isError).toBeUndefined();

  shared = false;
  const refused = await result(ctx, "meta_ads_list_page_posts", { page_id: "55" });
  expect(refused).toMatchObject({ isError: true, data: { code: "connector.refused" } });
  expect(v.calls.some((c) => c.key.includes("/feed"))).toBe(false);
});

/** Two ad accounts of two businesses, two Pages, and a campaign, a creative and a post in each. */
const twoClients = (extra: Record<string, Answer> = {}) =>
  fakeVendors({
    [`${GRAPH}/me/adaccounts`]: ({ url }) =>
      Response.json(
        // In two pages, as Meta gives a long list.
        url.searchParams.get("after")
          ? { data: [{ id: "act_2", name: "Bistro Ads", business: { id: "902", name: "Bistro Ltd" } }] }
          : {
              data: [{ id: "act_1", name: "Acme Ads", business: { id: "901", name: "Acme Ltd" } }],
              paging: { cursors: { after: "x" }, next: "https://graph.facebook.com/next" },
            },
      ),
    [`${GRAPH}/me/accounts`]: () =>
      Response.json({
        data: [
          { id: "55", name: "Acme Coffee" },
          { id: "66", name: "Bistro" },
        ],
      }),
    ...acmeAds,
    [`${GRAPH}/act_1/campaigns`]: () => Response.json({ data: [] }),
    [`${GRAPH}/10`]: () => Response.json({ id: "10", name: "Spring", status: "PAUSED", account_id: "1" }),
    [`${GRAPH}/20`]: () => Response.json({ id: "20", account_id: "2" }),
    [`${GRAPH}/7`]: () => Response.json({ id: "7", account_id: "1", effective_object_story_id: "66_1" }),
    [`${GRAPH}/8`]: () =>
      Response.json({ id: "8", account_id: "1", actor_id: "55", effective_object_story_id: "55_1" }),
    [`${GRAPH}/9`]: () => Response.json({ id: "9", account_id: "1" }),
    // Of the Page that is on: one in the other ad account, one that also names an Instagram account.
    [`${GRAPH}/18`]: () => Response.json({ id: "18", account_id: "2", actor_id: "55" }),
    [`${GRAPH}/19`]: ({ url }) =>
      Response.json({
        id: "19",
        account_id: "1",
        actor_id: "55",
        ...(url.searchParams.get("fields")?.includes("instagram_user_id") ? { instagram_user_id: "660" } : {}),
      }),
    "POST graph.facebook.com/v27.0/act_1/ads": () => Response.json({ id: "10" }),
    ...extra,
  });

test("Meta Ads narrowed to some ad accounts and Pages: every tool refuses the rest before it asks or changes anything there", async () => {
  const v = twoClients();
  const ctx = await world(v.http);
  const { connection } = await connect(v.http, "meta-ads");
  const choose = (choice: Parameters<typeof setConnectionResources>[4]) =>
    setConnectionResources(f.db, f.owner.id, f.org.id, connection.id, choice);
  // Listed before the choice: what a person turns off holds from the next call of a run already going.
  const tools = await createNativeConnectorToolSource(deps(v.http)).tools(ctx);
  const run = async (verb: string, input: Record<string, unknown>) => {
    const tool = tools.find((t) => t.connector?.tool === verb);
    if (!tool) throw new Error(`no tool ${verb}`);
    return tool.execute(input, ctx);
  };
  const ids = async (verb: string) => JSON.parse((await run(verb, {})).content).map((r: { id: string }) => r.id);
  await choose({ adAccounts: ["act_1"], pages: ["55"] });
  expect([await ids("list_ad_accounts"), await ids("list_pages")]).toEqual([["act_1"], ["55"]]);

  const story = (page_id: string) => ({ object_story_spec: { page_id, link_data: { link: "https://example.com" } } });
  const ad = { account: "1", adset_id: "10", name: "Ad" };
  const off: Record<string, Record<string, unknown>[]> = {
    list_campaigns: [{ account: "act_2" }, { account: "2" }],
    list_ad_sets: [{ account: "2" }, { account: "1", campaign_id: "20" }],
    list_ads: [{ account: "2" }, { account: "1", adset_id: "20" }],
    get_insights: [{ id: "act_2" }, { id: "20" }],
    list_page_posts: [{ page_id: "66" }],
    create_campaign: [{ account: "2", name: "A", objective: "OUTCOME_SALES" }],
    create_ad_set: [{ account: "2", campaign_id: "20" }],
    create_ad: [
      { ...ad, account: "2", creative: story("55") },
      { ...ad, creative: story("66") },
      // Meta also reads an object sent as text, a post by its id and a saved creative.
      { ...ad, creative: { object_story_spec: JSON.stringify({ page_id: "66" }) } },
      { ...ad, creative: { object_story_id: "66_9" } },
      { ...ad, creative_id: "7" },
      { ...ad, creative: { creative_id: "7" } },
      { ...ad, creative: { title: "No Page said" } },
      // One Page that is on doesn't carry what can't be read, names no Page, or is of another one.
      { ...ad, creative: { page_id: "55", object_story_spec: "{page_id:'66'}" } },
      { ...ad, creative: { page_id: "55", creative_id: "9" } },
      { ...ad, creative: { page_id: "55", id: "7" } },
      { ...ad, creative: { page_id: "55", object_story_spec: { page_id: { value: "66" } } } },
      { ...ad, creative: { ...story("55"), instagram_user_id: "660" } },
      { ...ad, creative: { object_id: "55", source_instagram_media_id: "6601" } },
      { ...ad, creative: { ...story("55"), dynamic_ad_voice: "DYNAMIC", place_page_set_id: "661" } },
      { ...ad, creative_id: "18" },
      { ...ad, creative_id: "19" },
      // JSON as a JSON string, and after a character nobody sees.
      { ...ad, creative: { page_id: "55", object_story_spec: JSON.stringify(JSON.stringify({ page_id: "66" })) } },
      { ...ad, creative: { page_id: "55", object_story_spec: `\u0000${JSON.stringify({ page_id: "66" })}` } },
      // An object where an id goes is no id, and what it holds is still read.
      { ...ad, creative: { page_id: "55", creative_id: { id: "7" } } },
      { ...ad, creative: { page_id: "55", id: { id: "7" } } },
      { ...ad, creative: { page_id: "55", object_story_id: { id: "66_1" } } },
      { ...ad, creative: { page_id: "55", place_page_set_id: { id: "661" } } },
      { ...ad, creative: { page_id: "55", instagram_permalink_url: { url: "https://example.com" } } },
      { ...ad, creative: { page_id: "55", video_id: { page_id: "66" } } },
      // A greeting that names a Page that is off, or may name one in what isn't JSON.
      ...[
        JSON.stringify({ page_id: "66" }),
        JSON.stringify([{ page_id: "66" }]),
        '[Acme] {"page_id":"66"}',
        `\u0000${JSON.stringify({ page_id: "66" })}`,
      ].map((page_welcome_message) => ({ ...ad, creative: { page_id: "55", page_welcome_message } })),
    ],
    update: [
      { id: "20", fields: { name: "B" } },
      { id: "10", fields: { creative: story("66") } },
      { id: "10", fields: { creative: JSON.stringify({ creative_id: "7", ...story("55") }) } },
      { id: "10", fields: { creative: { creative_id: "18" } } },
    ],
    pause: [{ id: "20" }],
    activate: [{ id: "20" }],
    set_budget: [{ id: "20", daily_budget: 500 }],
    archive: [{ id: "20" }],
    delete: [{ id: "20" }],
  };
  // A tool added later is tried here too.
  expect([...Object.keys(off), "list_ad_accounts", "list_pages"].sort()).toEqual(
    tools.map((t) => t.connector?.tool ?? "").sort(),
  );
  const before = v.calls.length;
  for (const [verb, inputs] of Object.entries(off))
    for (const input of inputs)
      expect({ verb, input, ...(await run(verb, input)) }).toMatchObject({
        isError: true,
        data: { code: "connector.refused" },
      });
  expect(v.calls.slice(before).filter((c) => !c.key.startsWith("GET"))).toEqual([]);

  // What is on goes through, by its account and by its own id.
  expect((await run("list_campaigns", { account: "1" })).isError).toBeUndefined();
  const words = { object_story_spec: { page_id: "55", link_data: { message: "[New] beans" } } };
  for (const creative of [{ creative: story("55") }, { creative: words }, { creative_id: "8" }])
    expect((await run("create_ad", { ...ad, ...creative })).content).toContain("Created the ad");

  // Meta gets what was checked, still as text but not one it could read another way.
  const twice = '{"page_id":"66","page_id":"55","video_data":{"video_id":123456789012345678}}';
  await run("create_ad", { ...ad, creative: { object_story_spec: twice } });
  const sent = () =>
    JSON.parse(v.calls.filter((c) => c.key.startsWith("POST") && c.key.endsWith("/ads")).at(-1)?.body.creative ?? "");
  expect(sent()).toEqual({
    object_story_spec: '{"page_id":"55","video_data":{"video_id":"123456789012345678"}}',
  });

  // A greeting is words too, whatever they start with, by itself or inside its JSON.
  const inside = (content: string) =>
    JSON.stringify({
      message: { autofill_message: { content }, ice_breakers: [{ title: "Hours?", response: content }] },
    });
  for (const page_welcome_message of [
    "[Acme] Hi {{user_first_name}}!",
    '"Beans" are back',
    inside("[Acme] Hi!"),
    inside('"Beans", please'),
  ]) {
    const creative = { object_story_spec: { page_id: "55", link_data: { page_welcome_message } } };
    expect((await run("create_ad", { ...ad, creative })).content).toContain("Created the ad");
    expect(sent()).toEqual(creative);
  }

  // Only ad accounts narrowed: a saved creative of the other one is still refused, wherever it is named.
  await choose({ pages: null });
  const posts = () => v.calls.filter((c) => c.key.startsWith("POST")).length;
  const asked = posts();
  for (const [verb, input] of [
    ["create_ad", { ...ad, creative_id: "18" }],
    ["create_ad", { ...ad, creative: { creative_id: "18" } }],
    ["update", { id: "10", fields: { creative: { creative_id: "18" } } }],
    ["update", { id: "10", fields: { creative: "18" } }],
  ] as const)
    expect((await run(verb, input)).content).toContain("act_2 is turned off");
  for (const creative of [{ creative_id: { id: "18" } }, { id: { id: "18" } }, { video_id: { creative_id: "18" } }])
    expect(await run("create_ad", { ...ad, creative })).toMatchObject({ data: { code: "connector.refused" } });
  expect(posts()).toBe(asked);
  expect((await run("create_ad", { ...ad, creative_id: "7" })).content).toContain("Created the ad");
  // A placeholder Meta fills in is no broken JSON, a label's id no saved creative's, and text stays text.
  const catalogue = {
    object_story_spec: {
      page_id: "55",
      template_data: { link: "{{product.url}}", page_welcome_message: '{"type":"VISUAL_EDITOR"}' },
    },
    url_tags: "{{campaign.name}}=1",
    adlabels: [{ id: "77" }],
  };
  expect((await run("create_ad", { ...ad, creative: catalogue })).content).toContain("Created the ad");
  expect(sent()).toEqual(catalogue);
  await choose({ pages: ["55"] });

  // All of one kind again, the other as it was.
  expect(await choose({ adAccounts: null })).toEqual({ adAccounts: null, pages: ["55"] });
  // A Page's id in another id's place stops before anything of that Page is read.
  const seen = v.calls.length;
  expect(await run("get_insights", { id: "66" })).toMatchObject({ isError: true, data: { code: "connector.refused" } });
  expect(v.calls.slice(seen).map((c) => c.key)).toEqual([`${GRAPH}/66`]);
  expect(await ids("list_pages")).toEqual(["55"]);
  expect((await run("list_page_posts", { page_id: "66" })).content).toContain("turned off");
  expect((await run("create_campaign", { account: "2", name: "A", objective: "OUTCOME_SALES" })).content).not.toContain(
    "turned off",
  );
  // None at all is a choice too.
  await choose({ adAccounts: [] });
  expect(await ids("list_ad_accounts")).toEqual([]);
  expect((await run("list_campaigns", { account: "1" })).content).toContain("turned off");
});

test("Meta Ads: what the sign-in shares is read for the choice, kept when the same business signs in again, all of it for another", async () => {
  let me = "88";
  let pagesAnswer = true;
  const v = twoClients({
    [`${GRAPH}/me`]: () => Response.json({ id: me, name: "Acme Ltd" }),
    [`${GRAPH}/me/accounts`]: () =>
      pagesAnswer
        ? Response.json({ data: [{ id: "55", name: "Acme Coffee" }] })
        : Response.json({ error: { message: "try later", code: 2 } }, { status: 500 }),
  });
  await world(v.http);
  const member = await addMember(f.db, f.org.id, "member");
  const { connection } = await connect(v.http, "meta-ads");
  const read = (who: string, id: string) => connectionResources(deps(v.http), who, f.org.id, id);
  expect(await read(f.owner.id, connection.id)).toEqual({
    adAccounts: {
      items: [
        { id: "act_1", name: "Acme Ads", owner: "Acme Ltd" },
        { id: "act_2", name: "Bistro Ads", owner: "Bistro Ltd" },
      ],
      chosen: null,
    },
    pages: { items: [{ id: "55", name: "Acme Coffee", owner: null }], chosen: null },
  });
  // A list Meta doesn't answer for is not an empty one, and doesn't take the other with it.
  pagesAnswer = false;
  expect((await read(member.id, connection.id)).pages.items).toBeNull();
  expect((await read(member.id, connection.id)).adAccounts.items).toHaveLength(2);
  // Who doesn't manage connectors only looks.
  const only = { adAccounts: ["act_1"] };
  await expect(setConnectionResources(f.db, member.id, f.org.id, connection.id, only)).rejects.toThrow();
  await setConnectionResources(f.db, f.owner.id, f.org.id, connection.id, only);

  const same = await connect(v.http, "meta-ads");
  expect(same.connection.resources).toEqual(only);
  me = "99";
  const other = await connect(v.http, "meta-ads");
  expect(other.connection.resources).toBeNull();
  expect((await read(f.owner.id, other.connection.id)).adAccounts.chosen).toBeNull();
});

test("Meta Ads: one id Meta refuses as it does an ended sign-in leaves the connection on; an ended one turns it off", async () => {
  let ended = false;
  const refused = () =>
    Response.json({ error: { message: "This method needs a Page's token", code: 190 } }, { status: 400 });
  const v = fakeVendors({
    [`${GRAPH}/55/insights`]: refused,
    [`${GRAPH}/me`]: () => (ended ? refused() : undefined),
  });
  const ctx = await world(v.http);
  const { connection } = await connect(v.http, "meta-ads");
  const { connectorConnections: c } = schema;
  const status = async () => (await f.db.select().from(c).where(eq(c.id, connection.id)))[0]?.status;
  const ask = () => result(ctx, "meta_ads_get_insights", { id: "55" });
  expect(await ask()).toMatchObject({ isError: true, data: { code: "connector.refused" } });
  expect(await status()).toBe("active");
  ended = true;
  expect(await ask()).toMatchObject({ isError: true, data: { code: "connector.needs_reconnect" } });
  expect(await status()).toBe("needs_reconnect");
});

test("Meta Ads while this server's own Meta app waits for its review: through Composio, and both ways side by side once it is approved", async () => {
  const v = fakeVendors();
  const ctx = await world(v.http);
  const fake = createFakeComposioClient();
  const tool = (slug: string, tags: string[] = []) => ({
    slug,
    description: slug,
    inputSchema: { type: "object" },
    tags,
  });
  fake.addTools("metaads", mcpPreset("meta-ads")?.composio?.version ?? "", [
    tool("METAADS_LIST_CAMPAIGNS", ["readOnlyHint"]),
    tool("METAADS_CREATE_CAMPAIGN"),
  ]);
  fake.answer("METAADS_GET_USER", { id: "42", name: "Acme Ads" });
  fake.answer("METAADS_LIST_CAMPAIGNS", { data: [] });
  const composio = { client: fake.client };
  const noServer = async () => {
    throw new Error("no MCP server in this test");
  };
  const approved: CustomDeps = {
    ...deps(v.http),
    composio,
    connect: withComposio(noServer, composio),
    composioPollMs: 0,
  };
  const waiting: CustomDeps = { ...approved, inReview: ["meta-ads"] };
  const throughComposio = async (d: CustomDeps, connectionId?: string) => {
    const serverUrl = composioToolkitUrl("metaads");
    const started = await connectCustomServer(d, f.owner.id, f.org.id, { serverUrl, connectionId });
    if (started.status !== "oauth") throw new Error(`expected oauth, got ${started.status}`);
    const state = new URL(started.authorizeUrl).searchParams.get("state") ?? "";
    const code = fake.state.links.at(-1)?.connectedAccountId ?? "";
    fake.activate(code, "", null);
    const { connection } = await completeOAuth(d, { id: f.owner.id }, { state, code });
    await syncCustomTools(d, connection);
    await acceptCustomSuggestion(d, f.owner.id, f.org.id, connection.id);
    return connection;
  };

  // No sign-in starts at Meta with an app it would refuse: "coming soon" only where Composio isn't there.
  const atMeta = (d: CustomDeps) => startOAuth(d, f.owner.id, f.org.id, "meta-ads");
  await expect(atMeta({ ...waiting, composio: null })).rejects.toThrow("coming soon");
  await expect(atMeta(waiting)).rejects.toThrow("not configured");
  // Who shows it to its vendor signs in with it meanwhile, and nobody else does.
  const reviewed: CustomDeps = { ...waiting, reviewers: [f.owner.id] };
  expect((await atMeta(reviewed)).authorizeUrl).toContain(APPS["meta-ads"].clientId);
  await expect(atMeta({ ...waiting, reviewers: ["someone-else"] })).rejects.toThrow("not configured");
  const before = await throughComposio(waiting);
  expect(before).toMatchObject({ toolPrefix: "meta_ads", accountId: "42" });
  // The apps know its service by its id: its address isn't the catalog's once the app is approved.
  expect(await listCustomServers(f.db, f.owner.id, f.org.id)).toMatchObject([
    { id: before.id, via: "composio", preset: "meta-ads" },
  ]);

  // Approved: a new sign-in is Meta's own, and its tools' names never meet those of the connection from before.
  const { authorizeUrl, connection: own } = await connect(v.http, "meta-ads");
  expect(authorizeUrl.searchParams.get("client_id")).toBe(APPS["meta-ads"].clientId);
  const custom = createConnectorToolSource(approved);
  const named = await custom.tools(ctx);
  expect(named.map((x) => x.name).sort()).toEqual(["meta_ads_create_campaign", "meta_ads_list_campaigns"]);
  const native = (await createNativeConnectorToolSource(approved).tools(ctx)).filter((x) => x.connectionId === own.id);
  expect(native.map((x) => x.name)).toContain("meta_ads_2_list_campaigns");
  const gateway = createToolGateway({ sources: [custom] });
  const ask = (name: string) =>
    gateway.invoke(ctx, {
      toolUseId: `tu_${name}`,
      name,
      input: { why: "The person asked for the spring campaign to be set up in this account today." },
    });
  expect((await ask("meta_ads_list_campaigns")).type).toBe("result");
  expect((await ask("meta_ads_create_campaign")).type).toBe("approval");

  // Reconectar signs in again where it was made: the same connection, its name and its tools.
  expect(await throughComposio(approved, before.id)).toMatchObject({
    id: before.id,
    label: before.label,
    toolPrefix: "meta_ads",
    serverUrl: composioToolkitUrl("metaads"),
  });
});

test("Meta's deauthorize callback drops that account's connections; an unsigned one is nobody", async () => {
  const v = fakeVendors();
  await world(v.http);
  const { connection } = await connect(v.http, "threads");
  const payload = Buffer.from(JSON.stringify({ user_id: "77", algorithm: "HMAC-SHA256" })).toString("base64url");
  const sign = (secret: string) => `${createHmac("sha256", secret).update(payload).digest("base64url")}.${payload}`;
  await expect(handleMetaCallback(deps(v.http), sign("someone-else"))).rejects.toThrow("Not a request");
  expect((await handleMetaCallback(deps(v.http), sign(APPS.threads.clientSecret))).removed).toBe(1);
  const [row] = await f.db
    .select()
    .from(schema.connectorConnections)
    .where(eq(schema.connectorConnections.id, connection.id));
  expect(row?.revokedAt).not.toBeNull();
});

test("TikTok: its client is client_key, no PKCE on the web; each draft upload asks", async () => {
  const v = fakeVendors();
  const ctx = await world(v.http);
  const { authorizeUrl, connection } = await connect(v.http, "tiktok");
  expect(authorizeUrl.searchParams.get("client_key")).toBe("fake-tiktok-key");
  expect(authorizeUrl.searchParams.get("client_id")).toBeNull();
  expect(authorizeUrl.searchParams.get("code_challenge")).toBeNull();
  expect(v.calls.find((c) => c.key === "POST open.tiktokapis.com/v2/oauth/token/")?.body).toMatchObject({
    client_key: "fake-tiktok-key",
    client_secret: "fake-tiktok-secret",
  });
  expect(connection).toMatchObject({ accountLabel: "@acme", accountId: "o1" });
  const why = "The person asked to send the launch video to their TikTok drafts to post tonight.";
  expect((await call(ctx, "tiktok_upload_draft", { file: crypto.randomUUID(), why })).type).toBe("approval");
});
