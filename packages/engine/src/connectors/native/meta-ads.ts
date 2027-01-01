import { and, eq, isNull, schema } from "@agenteschat/db";
import type { ToolOutput } from "../../tools/types";
import type { ConnectionSecret } from "../connections";
import { graphAnswer, graphFetch } from "./meta";
import {
  json,
  type NativeCall,
  NativeError,
  type NativeResource,
  type NativeService,
  type NativeTool,
  PAGE_MAX,
  pageSize,
  str,
} from "./types";

/**
 * Meta Ads (ADR 0170): the ad accounts a business shares with this server's Meta app through Facebook Login for
 * Business (a configuration, `CONNECTOR_META_ADS_CONFIG_ID`), whose system-user token doesn't expire. Nothing spends
 * without a person: campaigns, ad sets and ads are always created paused, `update` never touches status or budget,
 * and `activate` and `set_budget` ask every time. Of the Pages shared there it only reads: their names, and what they
 * published themselves (never comments or visitors' posts, which need a permission the sign-in doesn't ask for).
 * People may narrow it to some of those ad accounts and Pages (`resources`): `withinResources` holds every tool to it.
 */

export const MARKETING_API_VERSION = "v27.0";
const API = `https://graph.facebook.com/${MARKETING_API_VERSION}`;
/** Meta asks apps to say who calls; ours is the product, not a person. */
const USER_AGENT = "agentes.chat-agent";
const CAMPAIGN_FIELDS = "id,name,objective,status,effective_status,daily_budget,lifetime_budget";
const AD_SET_FIELDS =
  "id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,optimization_goal,billing_event";
const AD_FIELDS = "id,name,adset_id,campaign_id,status,effective_status,creative{id,name}";
/**
 * The action types that are conversions. Meta counts one purchase or lead under several (by source, and all together):
 * these are the "all together" ones, so none comes twice. An advertiser's own custom conversions come beside them.
 */
const CONVERSIONS = new Set([
  "omni_purchase",
  "lead",
  "omni_complete_registration",
  "omni_app_install",
  "onsite_conversion.messaging_conversation_started_7d",
  "contact_total",
  "schedule_total",
  "start_trial_total",
  "submit_application_total",
  "subscribe_total",
  "donate_total",
]);
const isConversion = (type: string) => CONVERSIONS.has(type) || type.startsWith("offsite_conversion.custom.");
/** What `update` may change: never status or money. */
const UPDATABLE = new Set([
  "name",
  "targeting",
  "creative",
  "optimization_goal",
  "bid_strategy",
  "end_time",
  "start_time",
]);

const tokenOf = (secret: ConnectionSecret) => {
  if (!secret.accessToken)
    throw new NativeError("connector.needs_reconnect", "The Meta sign-in is missing: reconnect it.");
  return secret.accessToken;
};

async function adsCall<T>(
  call: Pick<NativeCall, "http" | "secret">,
  method: "GET" | "POST" | "DELETE",
  path: string,
  params: Record<string, unknown> = {},
  writes = false,
): Promise<T> {
  const flat = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    flat.set(k, typeof v === "string" ? v : JSON.stringify(v));
  }
  const res = await graphFetch(
    call.http,
    `${API}${path}${method === "GET" && flat.size ? `?${flat}` : ""}`,
    {
      method,
      headers: {
        authorization: `Bearer ${tokenOf(call.secret)}`,
        "user-agent": USER_AGENT,
        ...(method === "GET" ? {} : { "content-type": "application/x-www-form-urlencoded" }),
      },
      ...(method === "GET" ? {} : { body: flat }),
    },
    "Meta",
    writes,
  );
  return graphAnswer<T>(res, "Meta", writes);
}

/** `act_123` from `123` or `act_123`. */
const account = (v: unknown) => {
  const raw = str(v).trim();
  if (!/^(act_)?\d{1,30}$/.test(raw))
    throw new NativeError("connector.refused", "Give the ad account as act_<number> (list_ad_accounts).");
  return raw.startsWith("act_") ? raw : `act_${raw}`;
};
const objectId = (v: unknown) => {
  const raw = str(v).trim();
  if (!/^\d{1,30}$/.test(raw)) throw new NativeError("connector.refused", "Give the id as Meta shows it (digits).");
  return raw;
};

const accountInput = { type: "string", description: "The ad account, act_<number> (list_ad_accounts)." } as const;
const idInput = {
  type: "string",
  pattern: "^[0-9]{1,30}$",
  description: "A campaign's, ad set's or ad's id.",
} as const;
const limitInput = { type: "integer", minimum: 1, maximum: 50, description: "How many (default 10)." } as const;
const nameInput = { type: "string", minLength: 1, maxLength: 400 } as const;
const moneyInput = {
  type: "integer",
  minimum: 100,
  description: "In the ad account's currency's smallest unit (cents): 5000 is 50.00.",
} as const;

/**
 * Every row of a list, page after page.
 * ponytail: up to 1,000. Past them a row can't be picked, and a narrowed connection doesn't use it; search on Meta's
 * side when a business shares more.
 */
async function everyRow<T>(call: Pick<NativeCall, "http" | "secret">, path: string, fields: string) {
  const rows: T[] = [];
  let after: string | undefined;
  for (let i = 0; i < 10; i++) {
    const page = await adsCall<{ data?: T[]; paging?: { cursors?: { after?: string }; next?: string } }>(
      call,
      "GET",
      path,
      { fields, limit: "100", after },
    );
    rows.push(...(page.data ?? []));
    after = page.paging?.next ? page.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return rows;
}

/** What people narrowed the connection to, read at each call: a check taken off holds from the next one on. */
async function resourcesOf(call: NativeCall) {
  const { connectorConnections: c } = schema;
  const [row] = await call.db
    .select({ resources: c.resources })
    .from(c)
    .where(and(eq(c.id, call.connection.id), isNull(c.revokedAt)));
  if (!row)
    throw new NativeError("connector.refused", "This connection was just replaced or removed. Nothing was done.");
  return row.resources ?? {};
}

const list =
  (path: string, fields: string, kind: "adAccounts" | "pages") =>
  async (input: Record<string, unknown>, call: NativeCall) => {
    const only = (await resourcesOf(call))[kind];
    if (only) {
      const rows = await everyRow<{ id: string }>(call, path, fields);
      return json(rows.filter((r) => only.includes(r.id)).slice(0, pageSize(input.limit)));
    }
    const page = await adsCall<{ data?: unknown[] }>(call, "GET", path, {
      fields,
      limit: String(pageSize(input.limit)),
    });
    return json(page.data ?? []);
  };

/** Where a creative names a Page: `page_id`, `sponsor_page_id`, a call to action's `page`, a post as `<page>_<post>`. */
const NAMES_PAGE = /(^|_)page(_ids?)?$|^(actor|object)_id$/;
const NAMES_POST = /(story|post)_id$/;
/** Where it names an Instagram or Threads account, a post there, or a set of Pages: Meta doesn't say which Page's. */
const NAMES_ELSEWHERE = /^((source_)?(instagram|ig|threads)_.*(id|url)|place_page_set_id)$/;
/** Where it names a saved creative; with no key, the whole creative is its id. An `id` deeper in is a label's, say. */
const NAMES_CREATIVE = /^((creative[_.])?id)?$/;

/** An ad's own words, which may start as JSON does ("[New] …"); `content` and `response` are a greeting's. */
const WORDS = /^(message|title|body|name|text|caption|content|response|(link_)?description)$/;
/**
 * A greeting is words or a JSON object sent as text. One that isn't JSON goes as given only while it holds no object
 * (a placeholder's two braces are none): without one it names no Page.
 */
const GREETING = "page_welcome_message";
const HOLDS_OBJECT = /(?<!\{)\{(?!\{)/;

/**
 * Text that may be JSON, however Meta takes it: also as a JSON string, or after characters nobody sees. No JSON starts
 * with two braces: that is a placeholder Meta fills in ("{{product.url}}").
 */
const LIKE_JSON = /^[\s\p{C}]*(["[]|\{(?!\{))/u;
/** An id too long for a number, kept as it was written. */
const keepId = (_key: string, value: unknown, at?: { source?: string }) =>
  Number.isInteger(value) && !Number.isSafeInteger(value) ? (at?.source ?? value) : value;

/**
 * What JSON sent as text says, as deep as it was wrapped; other text, as it is. Anywhere but in the ad's words, text
 * that looks like JSON and isn't is refused: Meta may read in it a Page nobody checked.
 */
function unwrapped(text: string, key: string): unknown {
  if (!LIKE_JSON.test(text)) return text;
  let inner: unknown;
  try {
    inner = JSON.parse(text, keepId);
  } catch {
    if (WORDS.test(key) || (key === GREETING && !HOLDS_OBJECT.test(text))) return text;
    throw new NativeError("connector.refused", `Nothing was done: ${key || "the creative"} isn't valid JSON.`);
  }
  return typeof inner === "string" ? unwrapped(inner, key) : inner;
}

/**
 * A creative whose JSON sent as text is written anew from what was read here (the ad's words stay as they are): Meta
 * gets what was checked, and still text, which is all some fields take (`page_welcome_message`).
 */
function plain(value: unknown, key = ""): unknown {
  if (typeof value === "string") {
    const inner = WORDS.test(key) ? value : unwrapped(value, key);
    return typeof inner === "string" ? inner : JSON.stringify(plain(inner, key));
  }
  if (Array.isArray(value)) return value.map((v) => plain(v, key));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v, k)]));
  return value;
}

/**
 * Every value a creative holds with its key, however deep; an `id` comes with what it is of ("adlabels.id"). An object
 * is also a value of its own key: in an id's place it is no id, and is refused as one.
 */
function leaves(value: unknown, key = ""): [key: string, value: string][] {
  if (typeof value === "string") {
    const inner = unwrapped(value, key);
    return typeof inner === "string" ? [[key, inner]] : leaves(inner, key);
  }
  if (Array.isArray(value)) return value.flatMap((v) => leaves(v, key));
  if (value && typeof value === "object") {
    const inside = Object.entries(value).flatMap(([k, v]) => leaves(v, k === "id" && key ? `${key}.id` : k));
    return key ? [[key, JSON.stringify(value)], ...inside] : inside;
  }
  return [[key, String(value)]];
}

/** The Pages a creative names. One that names what Meta doesn't say the Page of is refused. */
function pagesNamed(creative: [key: string, value: string][]) {
  const elsewhere = creative.find(([key]) => NAMES_ELSEWHERE.test(key));
  if (elsewhere)
    throw new NativeError(
      "connector.refused",
      `This connection uses only some Pages, and Meta doesn't say which one ${elsewhere[0]} is of. Give a creative without it: the ad goes out as the Page.`,
    );
  return creative.flatMap(([key, value]) =>
    NAMES_PAGE.test(key) ? [value] : NAMES_POST.test(key) ? [value.split("_")[0] ?? ""] : [],
  );
}

const unnamedPage = () =>
  new NativeError(
    "connector.refused",
    "This connection uses only some Pages, and this creative doesn't say which one it is from: give one that does (object_story_spec.page_id).",
  );

/** What says whose a saved creative is. */
const CREATIVE_FIELDS =
  "account_id,actor_id,effective_object_story_id,object_story_spec,instagram_user_id,source_instagram_media_id,source_threads_media_id,place_page_set_id";

/** The input keys that name an ad account, or something in one. */
const IN_ACCOUNT = ["account", "id", "campaign_id", "adset_id"];

/**
 * Refuses what the connection was narrowed away from, before anything is asked or changed there: an ad account, what is
 * in one, a Page, and a creative of either. Returns the input to go on with.
 */
async function withinResources(input: Record<string, unknown>, call: NativeCall) {
  const { adAccounts, pages } = await resourcesOf(call);
  if (!adAccounts && !pages) return input;
  const accountOn = (id: string) => {
    if (adAccounts && !adAccounts.includes(id))
      throw new NativeError(
        "connector.refused",
        `The ad account ${id} is turned off for agents in this connection. The ones it uses: list_ad_accounts.`,
      );
  };
  const pagesOn = (named: string[]) => {
    const off = named.find((id) => pages && !pages.includes(id));
    if (off !== undefined)
      throw new NativeError(
        "connector.refused",
        `The Page ${off} is turned off for agents in this connection. The ones it uses: list_pages.`,
      );
  };
  for (const key of IN_ACCOUNT) {
    if (!input[key]) continue;
    const own = key === "account" || str(input[key]).startsWith("act_");
    // Asked with only Pages narrowed too: a Page's id given here is in no ad account, and stops at that.
    accountOn(own ? account(input[key]) : await accountOf(call, objectId(input[key])));
  }
  if (input.page_id) pagesOn([str(input.page_id)]);

  const fields = input.fields as { creative?: unknown } | undefined;
  const given = input.creative_id ? { creative_id: input.creative_id } : (input.creative ?? fields?.creative);
  if (!given) return input;
  const creative = plain(given);
  const values = leaves(creative);
  const named = pages ? pagesNamed(values) : [];
  for (const [key, id] of values) {
    if (!NAMES_CREATIVE.test(key)) continue;
    const { account_id, ...saved } = await adsCall<{ account_id?: string }>(call, "GET", `/${objectId(id)}`, {
      fields: pages ? CREATIVE_FIELDS : "account_id",
    });
    accountOn(account(account_id));
    if (!pages) continue;
    const its = pagesNamed(leaves(saved));
    if (its.length === 0) throw unnamedPage();
    named.push(...its);
  }
  if (pages && named.length === 0) throw unnamedPage();
  pagesOn(named);
  if (input.creative_id) return input;
  return input.creative ? { ...input, creative } : { ...input, fields: { ...fields, creative } };
}

/** The ad account as Meta names it, so an answer never rests on what the agent was told. */
async function adAccount(call: NativeCall, id: unknown) {
  const a = await adsCall<{ id?: string; name?: string }>(call, "GET", `/${account(id)}`, { fields: "id,name" });
  return { id: a.id, name: a.name };
}

/** The ad account a campaign, an ad set or an ad is in. */
const accountOf = async (call: NativeCall, id: string) =>
  account((await adsCall<{ account_id?: string }>(call, "GET", `/${id}`, { fields: "account_id" })).account_id);

/**
 * An ad account's (or a parent's) campaigns, ad sets or ads, newest first, under the account they are in.
 * ponytail: Meta documents no order, so these are the newest of the first PAGE_MAX it gives; follow its pages when
 * accounts hold more.
 */
async function adObjects(call: NativeCall, input: Record<string, unknown>, name: string, path: string, fields: string) {
  const parent = input.campaign_id ?? input.adset_id;
  const page = await adsCall<{
    data?: { account_id?: string; created_time?: string }[];
    paging?: { next?: string };
  }>(call, "GET", path, { fields: `${fields},account_id,created_time`, limit: String(PAGE_MAX) });
  const made = (row: { created_time?: string }) => Date.parse(row.created_time ?? "") || 0;
  const rows = (page.data ?? []).sort((a, b) => made(b) - made(a));
  const shown = rows.slice(0, pageSize(input.limit));
  return json({
    ad_account: await adAccount(
      call,
      rows[0]?.account_id ?? (parent ? await accountOf(call, objectId(parent)) : input.account),
    ),
    [name]: shown,
    more: Boolean(page.paging?.next) || rows.length > shown.length,
  });
}

/** What was just created, as Meta has it. It exists whatever happens next: a read that fails is no failure to create. */
async function created(call: NativeCall, what: string, answer: { id?: string }) {
  if (!answer.id)
    throw new NativeError(
      "connector.unknown_result",
      `Meta didn't say whether it created the ${what}: it may exist. Check the list before creating it again.`,
    );
  const read = async () => {
    const item = await adsCall<{ id: string; name?: string; status?: string; account_id?: string }>(
      call,
      "GET",
      `/${objectId(answer.id)}`,
      { fields: "id,name,status,account_id" },
    );
    const ad_account = await adAccount(call, item.account_id);
    return { id: item.id, name: item.name, status: item.status, ad_account };
  };
  const item = await read().catch(() => ({ id: answer.id }));
  return {
    content: `Created the ${what}, paused: nothing spends until a person approves activate. ${JSON.stringify(item)}`,
    data: { ...item },
  };
}

const tools: Record<string, NativeTool> = {
  list_ad_accounts: {
    description: "The ad accounts this connection reaches: id (act_…), name, status, currency and amount spent.",
    input: { properties: { limit: limitInput } },
    run: list("/me/adaccounts", "id,name,account_status,currency,amount_spent,timezone_name", "adAccounts"),
  },
  list_campaigns: {
    description: "An ad account's campaigns, newest first, with status and budgets, under the account's name and id.",
    input: { properties: { account: accountInput, limit: limitInput }, required: ["account"] },
    run: (input, call) => adObjects(call, input, "campaigns", `/${account(input.account)}/campaigns`, CAMPAIGN_FIELDS),
  },
  list_ad_sets: {
    description:
      "The ad sets of an ad account, or of one campaign (campaign_id), newest first, under the account's name and id.",
    input: {
      properties: { account: accountInput, campaign_id: idInput, limit: limitInput },
      required: ["account"],
    },
    run: (input, call) =>
      adObjects(
        call,
        input,
        "ad_sets",
        input.campaign_id ? `/${objectId(input.campaign_id)}/adsets` : `/${account(input.account)}/adsets`,
        AD_SET_FIELDS,
      ),
  },
  list_ads: {
    description:
      "The ads of an ad account, or of one ad set (adset_id), newest first, under the account's name and id.",
    input: { properties: { account: accountInput, adset_id: idInput, limit: limitInput }, required: ["account"] },
    run: (input, call) =>
      adObjects(
        call,
        input,
        "ads",
        input.adset_id ? `/${objectId(input.adset_id)}/ads` : `/${account(input.account)}/ads`,
        AD_FIELDS,
      ),
  },
  get_insights: {
    description:
      "Results of an ad account, campaign, ad set or ad: spend, impressions, reach, clicks, CTR, CPC, actions and conversions (the actions that are conversions, each counted once; empty: none), under the ad account's name and id, for a period (date_preset: today, yesterday, last_7d, last_30d, this_month, last_month, maximum: the longest Meta keeps).",
    input: {
      properties: {
        id: { type: "string", description: "act_<number>, or a campaign's, ad set's or ad's id." },
        date_preset: {
          type: "string",
          enum: ["today", "yesterday", "last_7d", "last_30d", "this_month", "last_month", "maximum"],
        },
        level: { type: "string", enum: ["account", "campaign", "adset", "ad"], description: "Break it down by." },
      },
      required: ["id"],
    },
    async run(input, call) {
      const id = str(input.id).startsWith("act_") ? account(input.id) : objectId(input.id);
      type Action = { action_type: string; value: string };
      type Row = { account_id?: string; account_name?: string; actions?: Action[]; conversions?: Action[] };
      const page = await adsCall<{ data?: Row[] }>(call, "GET", `/${id}/insights`, {
        fields:
          "account_id,account_name,spend,impressions,reach,clicks,ctr,cpc,cpm,actions,conversions,campaign_name,adset_name,ad_name,date_start,date_stop",
        date_preset: str(input.date_preset) || "last_7d",
        ...(str(input.level) ? { level: str(input.level) } : {}),
        limit: "50",
      });
      const rows = page.data ?? [];
      return json({
        ad_account: rows[0]?.account_id
          ? { id: account(rows[0].account_id), name: rows[0].account_name }
          : await adAccount(call, id.startsWith("act_") ? id : await accountOf(call, id)),
        results: rows.map(({ account_id, account_name, ...row }) => ({
          ...row,
          // Meta spreads them over its two lists, and may name one in both.
          conversions: [...(row.actions ?? []), ...(row.conversions ?? [])].filter(
            (a, i, all) => isConversion(a.action_type) && all.findIndex((b) => b.action_type === a.action_type) === i,
          ),
        })),
      });
    },
  },
  list_pages: {
    description: "The Facebook Pages shared in the sign-in: id, name, category and followers.",
    input: { properties: { limit: limitInput } },
    run: list("/me/accounts", "id,name,category,followers_count", "pages"),
  },
  list_page_posts: {
    description:
      "What one of those Pages published recently, newest first: each post's text, date, link, shares and reactions (absent when Meta doesn't give them), under the Page's name and id.",
    input: {
      properties: {
        page_id: { type: "string", pattern: "^[0-9]{1,30}$", description: "The Page's id (list_pages)." },
        limit: limitInput,
      },
      required: ["page_id"],
    },
    external: true,
    async run(input, call) {
      const id = objectId(input.page_id);
      const page = await adsCall<{ id?: string; name?: string; access_token?: string }>(call, "GET", `/${id}`, {
        fields: "id,name,access_token",
      });
      if (!page.access_token)
        throw new NativeError(
          "connector.refused",
          "Meta doesn't let this connection read that Page: only the ones shared in the sign-in (list_pages).",
        );
      const asPage = { http: call.http, secret: { ...call.secret, accessToken: page.access_token } };
      const read = (fields: string) =>
        adsCall<{
          data?: {
            message?: string;
            created_time?: string;
            permalink_url?: string;
            shares?: { count?: number };
            reactions?: { summary?: { total_count?: number } };
          }[];
        }>(asPage, "GET", `/${id}/published_posts`, { fields, limit: String(pageSize(input.limit)) }).catch((error) => {
          // It is the Page's own token that Meta refused (no role there any more): the sign-in still works.
          if (error instanceof NativeError && error.code === "connector.needs_reconnect")
            throw new NativeError(
              "connector.refused",
              `Meta doesn't let this connection read the posts of the Page ${id}: check that who signed in still has a role on that Page. The other Pages aren't affected.`,
            );
          throw error;
        });
      const fields = "message,created_time,permalink_url,shares";
      const posts = await read(`${fields},reactions.limit(0).summary(total_count)`).catch((error) => {
        if (error instanceof NativeError && error.code === "connector.refused") return read(fields);
        throw error;
      });
      return json({
        page: { id: page.id, name: page.name },
        posts: (posts.data ?? []).map((p) => ({
          text: p.message ?? "",
          date: p.created_time,
          link: p.permalink_url ?? null,
          shares: p.shares?.count ?? 0,
          reactions: p.reactions?.summary?.total_count,
        })),
      });
    },
  },
  create_campaign: {
    description:
      "Create a campaign, paused. objective: OUTCOME_AWARENESS, OUTCOME_TRAFFIC, OUTCOME_ENGAGEMENT, OUTCOME_LEADS, OUTCOME_APP_PROMOTION or OUTCOME_SALES. special_ad_categories only when it is about credit, employment, housing or politics.",
    input: {
      properties: {
        account: accountInput,
        name: nameInput,
        objective: {
          type: "string",
          enum: [
            "OUTCOME_AWARENESS",
            "OUTCOME_TRAFFIC",
            "OUTCOME_ENGAGEMENT",
            "OUTCOME_LEADS",
            "OUTCOME_APP_PROMOTION",
            "OUTCOME_SALES",
          ],
        },
        special_ad_categories: {
          type: "array",
          items: { type: "string", enum: ["CREDIT", "EMPLOYMENT", "HOUSING", "ISSUES_ELECTIONS_POLITICS"] },
        },
      },
      required: ["account", "name", "objective"],
    },
    async run(input, call) {
      const answer = await adsCall<{ id?: string }>(
        call,
        "POST",
        `/${account(input.account)}/campaigns`,
        {
          name: str(input.name),
          objective: str(input.objective),
          status: "PAUSED",
          special_ad_categories: Array.isArray(input.special_ad_categories) ? input.special_ad_categories : [],
          // Wanted from v24 on when the budget is the ad sets' (error 4834011); false: each spends only its own.
          is_adset_budget_sharing_enabled: false,
        },
        true,
      );
      return created(call, "campaign", answer);
    },
  },
  create_ad_set: {
    description:
      'Create an ad set in a campaign, paused, with its budget (daily or lifetime, in cents), optimization goal, billing event and targeting (Meta\'s targeting object, e.g. {"geo_locations":{"countries":["BR"]},"age_min":18}).',
    input: {
      properties: {
        account: accountInput,
        campaign_id: idInput,
        name: nameInput,
        daily_budget: moneyInput,
        lifetime_budget: moneyInput,
        optimization_goal: {
          type: "string",
          description: "LINK_CLICKS, REACH, IMPRESSIONS, LANDING_PAGE_VIEWS, LEAD_GENERATION, OFFSITE_CONVERSIONS…",
        },
        billing_event: { type: "string", description: "IMPRESSIONS (the usual) or LINK_CLICKS." },
        targeting: { type: "object", additionalProperties: true },
        start_time: { type: "string", description: "ISO 8601." },
        end_time: { type: "string", description: "ISO 8601 (needed with lifetime_budget)." },
      },
      required: ["account", "campaign_id", "name", "optimization_goal", "billing_event", "targeting"],
    },
    async run(input, call) {
      const answer = await adsCall<{ id?: string }>(
        call,
        "POST",
        `/${account(input.account)}/adsets`,
        {
          campaign_id: objectId(input.campaign_id),
          name: str(input.name),
          status: "PAUSED",
          daily_budget: input.daily_budget,
          lifetime_budget: input.lifetime_budget,
          optimization_goal: str(input.optimization_goal),
          billing_event: str(input.billing_event),
          bid_strategy: "LOWEST_COST_WITHOUT_CAP",
          targeting: input.targeting,
          start_time: str(input.start_time) || undefined,
          end_time: str(input.end_time) || undefined,
        },
        true,
      );
      return created(call, "ad set", answer);
    },
  },
  create_ad: {
    description:
      "Create an ad in an ad set, paused, from an existing creative (creative_id) or a new one (creative: Meta's ad creative object, e.g. with object_story_spec).",
    input: {
      properties: {
        account: accountInput,
        adset_id: idInput,
        name: nameInput,
        creative_id: idInput,
        creative: { type: "object", additionalProperties: true },
      },
      required: ["account", "adset_id", "name"],
    },
    async run(input, call) {
      const creative = str(input.creative_id) ? { creative_id: objectId(input.creative_id) } : input.creative;
      if (!creative) return { content: "Give creative_id or creative.", isError: true };
      const answer = await adsCall<{ id?: string }>(
        call,
        "POST",
        `/${account(input.account)}/ads`,
        { adset_id: objectId(input.adset_id), name: str(input.name), status: "PAUSED", creative },
        true,
      );
      return created(call, "ad", answer);
    },
  },
  update: {
    description:
      "Change a campaign's, ad set's or ad's name, targeting, creative, optimization goal, bid strategy or dates. Never its status or budget: those are pause, activate and set_budget.",
    input: {
      properties: {
        id: idInput,
        fields: {
          type: "object",
          description: `What to change: ${[...UPDATABLE].join(", ")}.`,
          additionalProperties: true,
        },
      },
      required: ["id", "fields"],
    },
    async run(input, call) {
      const fields = (input.fields && typeof input.fields === "object" ? input.fields : {}) as Record<string, unknown>;
      const refused = Object.keys(fields).filter((k) => !UPDATABLE.has(k));
      if (refused.length > 0 || Object.keys(fields).length === 0) {
        return {
          content: `Not changed: update takes ${[...UPDATABLE].join(", ")}${refused.length ? `, not ${refused.join(", ")}` : ""}. Status and budget go through pause, activate and set_budget.`,
          isError: true,
        };
      }
      await adsCall(call, "POST", `/${objectId(input.id)}`, fields, true);
      return { content: "Updated." };
    },
  },
  pause: {
    description: "Pause a campaign, ad set or ad: it stops spending.",
    input: { properties: { id: idInput }, required: ["id"] },
    async run(input, call) {
      await adsCall(call, "POST", `/${objectId(input.id)}`, { status: "PAUSED" }, true);
      return { content: "Paused." };
    },
  },
  activate: {
    description: "Turn on a campaign, ad set or ad: it starts spending. Asks a person every time.",
    input: { properties: { id: idInput }, required: ["id"] },
    async run(input, call) {
      await adsCall(call, "POST", `/${objectId(input.id)}`, { status: "ACTIVE" }, true);
      return { content: "Active: it spends from now on." };
    },
  },
  set_budget: {
    description:
      "Set a campaign's or ad set's daily or lifetime budget, in cents. Asks a person every time; Meta allows 4 budget changes an hour per ad set.",
    input: {
      properties: { id: idInput, daily_budget: moneyInput, lifetime_budget: moneyInput },
      required: ["id"],
    },
    async run(input, call) {
      if (input.daily_budget === undefined && input.lifetime_budget === undefined) {
        return { content: "Give daily_budget or lifetime_budget.", isError: true };
      }
      await adsCall(
        call,
        "POST",
        `/${objectId(input.id)}`,
        { daily_budget: input.daily_budget, lifetime_budget: input.lifetime_budget },
        true,
      );
      return { content: "Budget set." };
    },
  },
  archive: {
    description: "Archive a campaign, ad set or ad: it stops and leaves the lists, its results kept.",
    input: { properties: { id: idInput }, required: ["id"] },
    async run(input, call) {
      await adsCall(call, "POST", `/${objectId(input.id)}`, { status: "ARCHIVED" }, true);
      return { content: "Archived." };
    },
  },
  delete: {
    description: "Delete a campaign, ad set or ad. It can't be undone.",
    input: { properties: { id: idInput }, required: ["id"] },
    async run(input, call) {
      await adsCall(call, "DELETE", `/${objectId(input.id)}`, {}, true);
      return { content: "Deleted." };
    },
  },
};

/**
 * Meta answers 190 for a sign-in that ended, and also for one id it won't take (a Page's, which wants the Page's own
 * token). Only `/me` tells them apart, so one id refused never turns the connection off.
 */
async function signInHolds(call: NativeCall, work: () => Promise<ToolOutput>) {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof NativeError) || error.code !== "connector.needs_reconnect") throw error;
    await adsCall(call, "GET", "/me", { fields: "id" });
    throw new NativeError(
      "connector.refused",
      "Meta doesn't take that id here, though the sign-in works. Give an ad account's, campaign's, ad set's or ad's id: a Page's works only in list_page_posts.",
    );
  }
}

type Shared = { id: string; name?: string; business?: { name?: string } };

export const metaAds: NativeService = {
  tools: Object.fromEntries(
    Object.entries(tools).map(([verb, tool]) => [
      verb,
      {
        ...tool,
        run: (input, call) => signInHolds(call, async () => tool.run(await withinResources(input, call), call)),
      } satisfies NativeTool,
    ]),
  ),
  async resources(secret, http) {
    const read = (path: string, fields: string) =>
      everyRow<Shared>({ secret, http }, path, fields).then(
        (rows): NativeResource[] =>
          rows.map((r) => ({ id: r.id, name: r.name || r.id, owner: r.business?.name ?? null })),
        (error) => {
          if (error instanceof NativeError && error.code === "connector.needs_reconnect") throw error;
          return null;
        },
      );
    const [adAccounts, pages] = await Promise.all([
      read("/me/adaccounts", "id,name,business{id,name}"),
      read("/me/accounts", "id,name"),
    ]);
    return { adAccounts, pages };
  },
  async account(secret, http) {
    const me = await adsCall<{ id?: string; name?: string }>({ http, secret }, "GET", "/me", { fields: "id,name" });
    if (!me.id) throw new NativeError("connector.failed", "Meta didn't say which account signed in. Try again.");
    // A business's system user has the app's own name, the same for every customer: the business says whose it is.
    const read = <T>(id: string, fields: string) => adsCall<T>({ http, secret }, "GET", `/${id}`, { fields });
    const business = await read<{ client_business_id?: string }>("me", "client_business_id")
      .then((user) => read<{ name?: string }>(objectId(user.client_business_id), "name"))
      .catch(() => null);
    return { label: business?.name ?? me.name ?? me.id, id: me.id };
  },
};
