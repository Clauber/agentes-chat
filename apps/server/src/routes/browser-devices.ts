import { BROWSER_RISKS, DEVICE_LIMITS, PAGE_LIMITS, PLAN_STEPS } from "@agenteschat/adapters/browser-device";
import {
  APPROVAL_REASON_MAX,
  addPanelFile,
  answerBrowserAction,
  authenticateBrowser,
  type BrowserDeviceRow,
  beginBrowserAction,
  browserPlatformOs,
  createBrowserPairing,
  createTargetCache,
  decidePanelApproval,
  findBrowserControl,
  followPanelChats,
  MAX_MESSAGE_LENGTH,
  memoryJudging,
  pairBrowser,
  pairedBrowser,
  pausePersonalBrowser,
  pollPersonalBrowser,
  postPanelMessage,
  readPanelChat,
  readUpPanelChat,
  removePersonalBrowser,
  requestLocale,
  stopPanelRun,
  teamKnows,
  tellPageWatch,
  typingInPanel,
  updatePersonalBrowser,
  waitInBrowserPlan,
} from "@agenteschat/engine";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { streamSSE } from "hono/streaming";
import { bodyWords, unansweredWords } from "../answer-words";
import { approvalShown } from "../approval-words";
import { requestLimitIp } from "../http/client-ip";
import { apiError, errorResponse, validationHook } from "../http/errors";
import { Approval } from "./app/approvals";
import {
  type AppDeps,
  body,
  createAppRouter,
  errors,
  json,
  noContent,
  OrgParams,
  requestBaseUrl,
  requireSession,
  security,
} from "./app/context";
import { Message } from "./app/schemas";

const tags = ["Browsers"];
const Name = z.string().trim().min(1).max(DEVICE_LIMITS.name);
const Agent = z.object({
  id: z.uuid(),
  name: z.string(),
  role: z.string().optional(),
  appearance: z.object({ color: z.string(), eyes: z.string(), accessory: z.string() }).optional(),
});
export const BrowserFields = {
  browsers: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      agentIds: z.array(z.uuid()),
      paused: z.boolean(),
      online: z.boolean(),
      lastSeenAt: z.string().nullable(),
      machineId: z.uuid().nullable().openapi({
        description:
          "The owner's computer it runs on, listed in `devices`; null: not known. An empty `name` reads as that computer's browser.",
      }),
    }),
  ),
  browserAgents: z.array(Agent),
};

const DeviceParams = OrgParams.extend({ browserId: z.uuid() });
const limit = { 429: errorResponse("Too many requests") };

/** Only the owner in an app session can pair a browser, name it and choose its agents. */
export function browserDeviceSettings(deps: AppDeps) {
  const app = createAppRouter(deps);
  const { db, adapters } = deps;
  const link = { db, pubsub: adapters.pubsub };
  app.use("/organizations/*", requireSession(deps.auth));
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/devices/browsers",
      tags,
      security,
      summary: "Create a one-use browser pairing code, good for five minutes",
      description:
        "`agentIds`: the agents the browser is connected for, each one the person can talk to and that has browser access. Left out, every such agent. `desktopApp`: made in the desktop app, so the extension opens that app instead of the web app.",
      request: {
        params: OrgParams,
        body: body(z.object({ agentIds: z.array(z.uuid()).max(100).optional(), desktopApp: z.boolean().optional() })),
      },
      responses: {
        201: json(z.object({ id: z.uuid(), code: z.string(), server: z.string(), expiresAt: z.string() })),
        ...errors,
        ...limit,
      },
    }),
    async (c) => {
      const userId = c.get("user").id;
      if (!(await adapters.rateLimiter.consume(`browser-pair:${userId}`, { limit: 20, windowMs: 600_000 })).allowed) {
        return apiError(c, 429, "rate_limited", "Too many codes");
      }
      const server = await requestBaseUrl(deps, c.req.raw.headers);
      c.header("Cache-Control", "no-store");
      const { orgId } = c.req.valid("param");
      return c.json({ server, ...(await createBrowserPairing(db, orgId, userId, c.req.valid("json"))) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/devices/browsers/{browserId}",
      tags,
      security,
      summary: "Rename one of my browsers, change its agents or the computer it runs on",
      request: {
        params: DeviceParams,
        body: body(
          z
            .object({
              name: Name.optional(),
              agentIds: z.array(z.uuid()).max(100).optional(),
              machineId: z.uuid().nullable().optional().openapi({
                description: "One of the caller's own computers, or null for none.",
              }),
            })
            .strict(),
        ),
      },
      responses: { ...noContent, ...errors },
    }),
    async (c) => {
      const { orgId, browserId } = c.req.valid("param");
      await updatePersonalBrowser(link, orgId, c.get("user").id, browserId, c.req.valid("json"));
      return c.body(null, 204);
    },
  );
  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/devices/browsers/{browserId}",
      tags,
      security,
      summary: "Disconnect my browser and revoke its credential",
      request: { params: DeviceParams },
      responses: { ...noContent, ...errors },
    }),
    async (c) => {
      const { orgId, browserId } = c.req.valid("param");
      await removePersonalBrowser(link, orgId, c.get("user").id, browserId);
      return c.body(null, 204);
    },
  );
  return app;
}

const Browser = z.object({
  id: z.uuid(),
  name: z.string(),
  workspace: z.string(),
  orgId: z.uuid(),
  agents: z.array(Agent),
  desktopApp: z.boolean().optional(),
});
const Domains = z.array(z.string()).nullable();
const Offer = z.object({
  id: z.uuid(),
  run: z.uuid().optional().openapi({ description: "The agent's turn: its plans are done in order." }),
  agentId: z.uuid(),
  agentName: z.string(),
  expiresAt: z.number(),
  domains: Domains,
  command: z.object({}).passthrough(),
});
/** How many steps of a plan, or which of them. */
const Steps = z.number().int().min(0).max(PLAN_STEPS);
const More = z.object({ id: z.uuid(), steps: z.array(z.object({}).passthrough()), open: z.boolean() });
const Hold = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/),
  risk: z.enum(BROWSER_RISKS),
  site: z.string().max(DEVICE_LIMITS.url),
  target: z.string().max(200).optional(),
  beside: z.string().max(200).optional(),
  value: z.string().max(DEVICE_LIMITS.input).optional(),
  link: z.string().max(DEVICE_LIMITS.url).optional(),
  step: Steps,
  tab: z.string().max(64).optional(),
});
const Answer = z
  .object({
    ok: z.boolean(),
    text: z.string().max(DEVICE_LIMITS.text),
    image: z
      .string()
      .max(DEVICE_LIMITS.image)
      .startsWith("/9j/")
      .regex(/^[a-zA-Z0-9+/]+=*$/)
      .optional(),
    hold: Hold.optional().openapi({ description: "The plan stopped before this action, which a person decides." }),
    partly: z.boolean().optional().openapi({ description: "It failed with some of its steps done." }),
    going: z.boolean().optional().openapi({
      description: "The steps after these are sure to be done and still are being. A second answer ends the plan.",
    }),
  })
  .strict();
type ExtensionEnv = { Variables: { device: BrowserDeviceRow } };

const ChatParams = z.object({ agentId: z.uuid() });
/** What a page calls itself, or a value on it: as long as the page likes, so it is cut and never a reason to refuse. */
const PageWords = z.string().transform((words) => words.slice(0, 1000));
const Page = z.object({
  url: z.string().max(DEVICE_LIMITS.url),
  title: PageWords,
  tab: z.string().max(64).optional(),
  selection: z.string().max(PAGE_LIMITS.selection).optional(),
  element: z.object({ label: PageWords, html: z.string().max(PAGE_LIMITS.html) }).optional(),
  shows: z.string().max(PAGE_LIMITS.shows).optional(),
});
/** 5 MB of file: with the fields around it, inside the body every `/api` route takes. A larger one goes in the app. */
const PANEL_FILE_CHARS = Math.ceil((5 * 1024 * 1024) / 3) * 4;
const PING_MS = 15_000;
/** The panel dials again: a longer stream would outlive the checks made when it opened. */
const FOLLOW_MS = 10 * 60_000;
/** Streams one browser keeps open in one process, one to a window's panel; past it a new one is refused. */
const MAX_STREAMS_PER_BROWSER = 20;

/**
 * A browser credential reports presence, takes commands, and holds one conversation per agent its owner gave it: their
 * own DM with that agent (ADR 0341 §1). It opens nothing else of the app.
 */
export function browserDeviceRoutes(deps: AppDeps) {
  const { db, config, adapters } = deps;
  const { pubsub, rateLimiter } = adapters;
  const link = { db, pubsub, secret: config.AGENTES_SECRET };
  const cache = createTargetCache();
  const app = new OpenAPIHono<ExtensionEnv>({ defaultHook: validationHook<ExtensionEnv>() });
  app.openAPIRegistry.registerComponent("securitySchemes", "browserDevice", { type: "http", scheme: "bearer" });
  const security = [{ browserDevice: [] as string[] }];
  const refused = { ...errors, ...limit, 409: errorResponse("The request ended") };
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.openapi(
    createRoute({
      method: "post",
      path: "/pair",
      tags,
      summary: "Exchange one code for a browser device credential",
      description:
        "The browser is listed under its owner's computer when the request's platform (`Sec-CH-UA-Platform`, else its User-Agent) matches exactly one of theirs, and then named after it.",
      request: { body: body(z.object({ code: z.string().regex(/^acbp_[A-Za-z0-9_-]{32}$/), name: Name }).strict()) },
      responses: { 200: json(z.object({ token: z.string(), browser: Browser })), ...errors, ...limit },
    }),
    async (c) => {
      const ip = requestLimitIp(c.req.raw.headers, config.TRUSTED_PROXIES);
      if (!(await rateLimiter.consume(`browser-exchange:${ip}`, { limit: 30, windowMs: 60_000 })).allowed)
        return apiError(c, 429, "rate_limited", "Too many tries");
      const { code, name } = c.req.valid("json");
      return c.json(await pairBrowser(link, code, name, browserPlatformOs(c.req.raw.headers)), 200);
    },
  );
  app.use("*", async (c, next) => {
    const token = /^Bearer ([^ ]+)$/i.exec(c.req.header("Authorization") ?? "")?.[1];
    const device = await authenticateBrowser(db, token ?? "");
    if (!(await rateLimiter.consume(`browser:${device.id}`, { limit: 2400, windowMs: 60_000 })).allowed)
      return apiError(c, 429, "rate_limited", "Slow down");
    c.set("device", device);
    await next();
  });
  app.openapi(
    createRoute({
      method: "get",
      path: "/status",
      tags,
      security,
      summary: "This profile and its authorized agents",
      responses: { 200: json(Browser.extend({ paused: z.boolean() })), ...refused },
    }),
    async (c) => {
      const device = c.get("device");
      return c.json({ ...(await pairedBrowser(db, device)), paused: device.paused }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/poll",
      tags,
      security,
      summary: "Report presence and receive the work that waits",
      description:
        "From `protocol` 2 on, every plan that waits, each already started, which of `running` were called off, and in `more` the steps written since for those in `have`, which says how many of each it has. Before that, one command in `offer`, to be begun with `/begin`.",
      request: {
        body: body(
          z.object({
            wait: z.boolean().optional(),
            protocol: z.number().int().min(1).max(100).optional(),
            running: z.array(z.uuid()).max(100).optional(),
            have: z.record(z.uuid(), Steps).optional(),
          }),
        ),
      },
      responses: {
        200: json(
          z.object({ offer: Offer.nullable(), offers: z.array(Offer), ended: z.array(z.uuid()), more: z.array(More) }),
        ),
        ...refused,
      },
    }),
    async (c) => {
      const work = await pollPersonalBrowser(link, c.get("device"), c.req.valid("json"), c.req.raw.signal);
      return c.json({ offer: work.offers[0] ?? null, ...work }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/begin",
      tags,
      security,
      summary: "Check access and start this action exactly once",
      request: { body: body(z.object({ id: z.uuid() })) },
      responses: { 200: json(z.object({ domains: Domains })), ...refused },
    }),
    async (c) => c.json(await beginBrowserAction(link, c.get("device"), c.req.valid("json").id), 200),
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/find",
      tags,
      security,
      summary: "Which control a step means, when the page has none so called",
      request: {
        body: body(
          z.object({
            id: z.uuid(),
            step: Steps,
            url: z.string().max(DEVICE_LIMITS.url),
            controls: z.string().max(DEVICE_LIMITS.text).openapi({ description: "The page's own list, a line each." }),
          }),
        ),
      },
      responses: {
        200: json(
          z
            .object({ ref: z.string().optional(), line: z.string().optional() })
            .openapi({ description: "Neither: nobody can tell." }),
        ),
        ...refused,
      },
    }),
    async (c) => {
      const { id, ...miss } = c.req.valid("json");
      if (!(await rateLimiter.consume(`browser-find:${id}`, { limit: PLAN_STEPS, windowMs: 120_000 })).allowed)
        return apiError(c, 429, "rate_limited", "Slow down");
      const judge = deps.extras?.context?.judge;
      return c.json((await findBrowserControl({ ...link, judge, cache }, c.get("device"), id, miss)) ?? {}, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/wait",
      tags,
      security,
      summary: "Whether the agent's colleagues are there, where a step waits for them",
      description: "Answers at once. The extension asks again until `over`, or for a while.",
      request: {
        body: body(
          z.object({
            id: z.uuid(),
            step: Steps,
            told: z.array(z.uuid()).max(50).optional().openapi({
              description: "The turns of those that told the agent something by name since it last waited.",
            }),
          }),
        ),
      },
      responses: {
        200: json(
          z.object({
            said: z.string().openapi({ description: "How it stands, for the agent." }),
            over: z.boolean(),
            most: z.number().int().openapi({ description: "How long this may be waited for, in milliseconds." }),
            nth: z
              .number()
              .int()
              .optional()
              .openapi({ description: "The how manieth wait of the agent's turn for all of them." }),
          }),
        ),
        ...refused,
      },
    }),
    async (c) => c.json(await waitInBrowserPlan(link, c.get("device"), c.req.valid("json")), 200),
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/answer",
      tags,
      security,
      summary: "Finish this action or decline it",
      request: { body: body(z.object({ id: z.uuid(), answer: Answer })) },
      responses: { ...noContent, ...refused },
    }),
    async (c) => {
      const { id, answer } = c.req.valid("json");
      await answerBrowserAction(link, c.get("device"), id, answer);
      return c.body(null, 204);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/pause",
      tags,
      security,
      summary: "Pause control from the browser, or give it back",
      request: { body: body(z.object({ paused: z.boolean() })) },
      responses: { ...noContent, ...refused },
    }),
    async (c) => {
      await pausePersonalBrowser(link, c.get("device"), c.req.valid("json").paused);
      return c.body(null, 204);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/chat/{agentId}",
      tags,
      security,
      summary: "My conversation with one of this browser's agents",
      description:
        "The same direct conversation the app shows: its newest messages, their approvals and the work in it.",
      request: {
        params: ChatParams,
        query: z.object({
          before: z.iso.datetime().optional(),
          limit: z.coerce.number().int().min(1).max(100).optional(),
        }),
      },
      responses: {
        200: json(
          z.object({
            channelId: z.uuid().nullable().openapi({ description: "Null: nothing was said yet." }),
            messages: z.array(Message),
            approvals: z.array(
              Approval.extend({
                words: z.string().openapi({ description: "Its title in the caller's language." }),
                inApp: z.boolean().openapi({
                  description:
                    "A yes to it is given only in the app, where the whole of it is read. A no is taken here.",
                }),
                code: z.string().nullable().openapi({ description: "The command it would run, whole." }),
                rows: z.array(z.object({ label: z.string(), value: z.string() })).openapi({
                  description:
                    "Every other value it would run with, whole, while it waits. None for an email or a held action of this browser: `email` and `params.snapshot` have it all.",
                }),
              }),
            ),
            runs: z.array(
              z.object({
                runId: z.uuid(),
                status: z.string(),
                startedAt: z.string().nullable(),
                pendingMessageIds: z.array(z.uuid()),
              }),
            ),
            unanswered: z.object({ words: z.string(), failed: z.boolean() }).nullable().openapi({
              description:
                "Why nothing answers what I said last, in my language. `failed` false: it waits, and answers by itself.",
            }),
          }),
        ),
        ...refused,
      },
    }),
    async (c) => {
      const { before, limit } = c.req.valid("query");
      const locale = requestLocale(c.req.header("accept-language")) ?? "en";
      const options = { limit, before: before ? new Date(before) : undefined, locale };
      const chat = await readPanelChat(db, c.get("device"), c.req.valid("param").agentId, options);
      const messages = chat.messages.map((m) => ({ ...m, body: bodyWords(locale, m) }));
      const approvals = chat.approvals.map((a) => ({ ...a, ...approvalShown(locale, a) }));
      return c.json(
        { ...chat, messages, approvals, unanswered: chat.unanswered && unansweredWords(locale, chat.unanswered) },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/chat/{agentId}",
      tags,
      security,
      summary: "Say something to one of this browser's agents",
      request: {
        params: ChatParams,
        body: body(
          z
            .object({
              body: z.string().max(MAX_MESSAGE_LENGTH * 10),
              clientId: z.string().max(64).optional(),
              pages: z.array(Page).max(PAGE_LIMITS.pages).optional().openapi({
                description: "The pages it is about, kept as `meta.pages` and read by the agent as outside text.",
              }),
              attachments: z.array(z.uuid()).max(10).optional(),
              steer: z.literal("now").optional(),
              team: z.array(z.uuid()).max(50).optional().openapi({
                description:
                  "The browser's other agents this same request went to: each agent learns who has the rest of it.",
              }),
              draft: z.boolean().optional().openapi({
                description: "I want words for the field I'm writing in: the answer brings them in one text block.",
              }),
              seen: z.string().max(DEVICE_LIMITS.text).optional().openapi({
                description:
                  "The one page it is about, as this browser reads it for the agent now: the agent starts with it in hand.",
              }),
            })
            .strict(),
        ),
      },
      responses: { 201: json(Message, "Created"), ...refused },
    }),
    async (c) => {
      const device = c.get("device");
      // The app's own limit, shared with it: the panel is one more place the same person writes from.
      const allowed = await rateLimiter.consume(`post:${device.ownerUserId}`, { limit: 30, windowMs: 10_000 });
      if (!allowed.allowed) return apiError(c, 429, "rate_limited", "Slow down");
      const message = await postPanelMessage(
        {
          ...link,
          judge: deps.extras?.context?.judge,
          talker: deps.extras?.talker,
          gifs: adapters.gifs,
          files: deps.extras?.artifacts,
        },
        device,
        c.req.valid("param").agentId,
        c.req.valid("json"),
      );
      deps.wakeWorkers?.();
      return c.json(message, 201);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/chat/{agentId}/files",
      tags,
      security,
      summary: "Add a file to this conversation, for my next message",
      description: "A picture of the page or a file of mine, as base64. Name its id in the message's `attachments`.",
      request: {
        params: ChatParams,
        body: body(
          z
            .object({
              name: z.string().trim().min(1),
              contentType: z.string().max(200),
              data: z.base64().max(PANEL_FILE_CHARS),
            })
            .strict(),
        ),
      },
      responses: { 201: json(z.object({ id: z.uuid(), title: z.string() }), "Created"), ...refused },
    }),
    async (c) => {
      const artifacts = deps.extras?.artifacts;
      if (!artifacts) throw new Error("artifacts are not configured on this server");
      const { name, contentType, data } = c.req.valid("json");
      const file = { name, contentType, bytes: new Uint8Array(Buffer.from(data, "base64")) };
      return c.json(await addPanelFile(artifacts, c.get("device"), c.req.valid("param").agentId, file), 201);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/chat/{agentId}/watch",
      tags,
      security,
      summary: "Tell the agent a value I had this browser watch reached what I asked",
      description:
        "The browser looks and compares by itself, and calls this only then. The agent reads it as outside text, and only answers.",
      request: {
        params: ChatParams,
        body: body(
          z
            .object({
              id: z.uuid(),
              url: z.string().max(DEVICE_LIMITS.url),
              title: PageWords,
              label: PageWords,
              was: PageWords,
              now: PageWords.nullable().openapi({
                description: "Null when the page no longer shows it: the browser stopped watching.",
              }),
              when: z.union([
                z.object({ kind: z.literal("change") }).strict(),
                z.object({ kind: z.enum(["below", "above"]), value: z.number() }).strict(),
              ]),
            })
            .strict(),
        ),
      },
      responses: { ...noContent, ...refused },
    }),
    async (c) => {
      const device = c.get("device");
      // Each wakes an agent: a page that keeps changing costs the workspace this much at most.
      const allowed = await rateLimiter.consume(`browser-watch:${device.id}`, { limit: 30, windowMs: 3_600_000 });
      if (!allowed.allowed) return apiError(c, 429, "rate_limited", "Slow down");
      await tellPageWatch({ db, pubsub }, device, c.req.valid("param").agentId, c.req.valid("json"));
      deps.wakeWorkers?.();
      return c.body(null, 204);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/chat/{agentId}/read",
      tags,
      security,
      summary: "I have this conversation in front of me",
      request: { params: ChatParams },
      responses: { ...noContent, ...refused },
    }),
    async (c) => {
      await readUpPanelChat({ db, pubsub }, c.get("device"), c.req.valid("param").agentId);
      return c.body(null, 204);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/chat/{agentId}/typing",
      tags,
      security,
      summary: "I am writing to this agent",
      description: "Nothing of what I write. The agent's computer gets ready to answer.",
      request: { params: ChatParams },
      responses: { ...noContent, ...refused },
    }),
    async (c) => {
      const warm = deps.extras?.warmWhileTyping;
      await typingInPanel({ db, warm }, c.get("device"), c.req.valid("param").agentId);
      return c.body(null, 204);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/chat/{agentId}/stop",
      tags,
      security,
      summary: "Stop the agent's work in this conversation",
      request: { params: ChatParams, body: body(z.object({ runId: z.uuid() })) },
      responses: { ...noContent, ...refused },
    }),
    async (c) => {
      await stopPanelRun({ db, pubsub }, c.get("device"), c.req.valid("param").agentId, c.req.valid("json").runId);
      return c.body(null, 204);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/chat/{agentId}/decide",
      tags,
      security,
      summary: "Decide a request on a card of this conversation",
      description: "Refuses any of them. Approves what this browser would do, and nothing else (409).",
      request: {
        params: ChatParams,
        body: body(
          z.object({
            approvalId: z.uuid(),
            decision: z.enum(["approve", "refuse"]),
            reason: z.string().max(APPROVAL_REASON_MAX).optional(),
          }),
        ),
      },
      responses: { 200: json(Approval), ...refused },
    }),
    async (c) => {
      const { approvalId, ...input } = c.req.valid("json");
      const memory = deps.extras?.context ? memoryJudging(deps.extras.context) : undefined;
      const { agentId } = c.req.valid("param");
      const view = await decidePanelApproval({ db, pubsub, memory }, c.get("device"), agentId, approvalId, input);
      deps.wakeWorkers?.();
      return c.json(view, 200);
    },
  );
  const search = { db, search: adapters.search, gateway: { embed: async () => null } };
  app.openapi(
    createRoute({
      // The address goes in the body: a query string ends in access logs.
      method: "post",
      path: "/page",
      tags,
      security,
      summary: "What the workspace already has about the page in front",
      description:
        "Messages of channels, tasks, files and wiki pages I can read, none of a direct conversation, with a link to the page, whatever the link carries after `?`, then those that only have its name. Send the address without `?` and `#`: what an item's own links carry is in `links`. No model is called, and nothing of it is stored.",
      request: {
        body: body(z.object({ url: z.string().max(DEVICE_LIMITS.url), title: PageWords }).strict()),
      },
      responses: {
        200: json(
          z.object({
            items: z.array(
              z.object({
                kind: z.enum(["message", "issue", "file", "wiki"]),
                id: z.uuid(),
                title: z.string(),
                by: z.string().nullable().openapi({ description: "Who wrote it, or whose task it is." }),
                mine: z.boolean(),
                channel: z.string().nullable(),
                at: z.string(),
                due: z.string().nullable(),
                path: z.string().openapi({ description: "Its page in the app, from the server's root." }),
                links: z.array(z.string()).openapi({
                  description:
                    'What follows `?` in each of its links to the page (`""`: nothing). None: only the page\'s name is in it.',
                }),
              }),
            ),
          }),
        ),
        ...refused,
      },
    }),
    async (c) => {
      const device = c.get("device");
      // Twice a page at most, and it answers with words of channels: enough for a person, too little to go through them.
      const allowed = await rateLimiter.consume(`browser-page:${device.id}`, { limit: 60, windowMs: 300_000 });
      if (!allowed.allowed) return apiError(c, 429, "rate_limited", "Slow down");
      return c.json({ items: await teamKnows(search, device, c.req.valid("json")) }, 200);
    },
  );
  /** How many streams each browser has open here. */
  const streams = new Map<string, number>();
  app.openapi(
    createRoute({
      method: "get",
      path: "/events",
      tags,
      security,
      summary: "My conversations with this browser's agents as they happen",
      description:
        "Server-sent events: `ready`, then `{ agentId, event }` for each of a conversation's own (`message.created`, `agent.run`, `agent.tool`, `approval.created`…). It ends when what I may read changes, when the server missed something, and after ten minutes: ask again.",
      responses: {
        200: { description: "A stream", content: { "text/event-stream": { schema: z.string() } } },
        ...refused,
      },
    }),
    async (c) => {
      const { id } = c.get("device");
      const others = streams.get(id) ?? 0;
      if (others >= MAX_STREAMS_PER_BROWSER) return apiError(c, 429, "rate_limited", "Too many panels are open");
      streams.set(id, others + 1);
      const leave = () => {
        const left = (streams.get(id) ?? 1) - 1;
        if (left > 0) streams.set(id, left);
        else streams.delete(id);
      };
      let send: (event: string, data: unknown) => void = () => {};
      let over = false;
      let close: () => void = () => {
        over = true;
      };
      const off = await followPanelChats({ db, pubsub }, c.get("device"), {
        event: (agentId, event) => send(event.type, { agentId, event }),
        ended: () => close(),
      }).catch((error) => {
        leave();
        throw error;
      });
      return streamSSE(c, async (stream) => {
        const ended = new Promise<void>((resolve) => {
          if (over) resolve();
          close = resolve;
        });
        let written = Promise.resolve();
        const write = (next: () => Promise<unknown>) => {
          written = written.then(next).then(() => {}, close);
        };
        send = (event, data) => write(() => stream.writeSSE({ event, data: JSON.stringify(data) }));
        const ping = setInterval(() => write(() => stream.write(": ping\n\n")), PING_MS);
        const last = setTimeout(close, FOLLOW_MS);
        stream.onAbort(close);
        send("ready", {});
        await ended;
        clearInterval(ping);
        clearTimeout(last);
        off();
        leave();
        await written;
      }) as never;
    },
  );
  app.openapi(
    createRoute({
      method: "delete",
      path: "/disconnect",
      tags,
      security,
      summary: "Revoke this browser's own token",
      responses: { ...noContent, ...refused },
    }),
    async (c) => {
      const { orgId, ownerUserId, id } = c.get("device");
      await removePersonalBrowser(link, orgId, ownerUserId, id);
      return c.body(null, 204);
    },
  );
  return app;
}
