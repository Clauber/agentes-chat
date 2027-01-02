import { retryInSeconds } from "@agenteschat/adapters";
import {
  ackExternalTurn,
  authenticateExternalAgent,
  beatExternalTurn,
  claimExternalTurn,
  EXTERNAL_AGENT_LIMITS,
  EXTERNAL_CLAIM_WAIT_MS,
  EXTERNAL_CONTRACT,
  type ExternalPrincipal,
  failExternalTurn,
  openExternalSession,
  replyExternalTurn,
  sessionReplaced,
  TooManyError,
} from "@agenteschat/engine";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { requestLimitIp } from "../http/client-ip";
import { apiError, domainErrorResponse, errorResponse, validationHook } from "../http/errors";
import type { AppDeps } from "./app/context";

type Env = { Variables: { agent: ExternalPrincipal } };

/** A reply's text (`EXTERNAL_AGENT_LIMITS.text` characters, up to four bytes each) and a few fields. */
const MAX_BODY = 512 * 1024;

const RATE = {
  /** An adapter claims, sends heartbeats and replies for each turn. */
  callsMinute: { limit: 600, windowMs: 60_000 },
  /** Calls with a token that names no agent, per address. */
  badTokenMinute: { limit: 30, windowMs: 60_000 },
} as const;

const security = [{ externalAgentToken: [] }];
const errors = {
  400: errorResponse("Invalid request"),
  401: errorResponse("Missing, revoked or unknown agent token"),
  404: errorResponse("No such turn of this agent"),
  409: errorResponse(
    "Stop on external_agent.session_replaced. Reclaim on external_agent.turn_not_claimed. Discard on external_agent.turn_closed. Retry later on external_agent.paused.",
  ),
  413: errorResponse("Body too large"),
  429: errorResponse("Too many requests (see Retry-After)"),
};
const json = <T extends z.ZodType>(schema: T, description = "OK") => ({
  description,
  content: { "application/json": { schema } },
});

const Turn = z
  .object({
    id: z.string(),
    state: z.enum(["work", "settle"]).openapi({
      description: "`work`: think and reply. `settle`: its reply is posted already; only acknowledge it.",
    }),
    attempt: z.number().int().openapi({
      description: "Above 1, an earlier attempt didn't finish and may have done some of the work.",
    }),
    conversation: z.object({
      id: z.string(),
      kind: z.enum(["dm", "channel"]),
      thread_id: z.string().nullable(),
      name: z.string(),
    }),
    messages: z
      .array(
        z.object({
          id: z.string(),
          sender: z.object({ id: z.string(), name: z.string() }),
          text: z.string(),
          files: z.number().int(),
          created_at: z.string(),
        }),
      )
      .openapi({ description: "Oldest first. Answer the last message. Empty on settle." }),
    reply_message_id: z.string().nullable(),
  })
  .openapi("ExternalAgentTurn");

/** The session a call belongs to: what `POST /session` returned. An older one is refused. */
const Session = z.object({ epoch: z.number().int().min(1) });
const TurnParams = z.object({ turnId: z.uuid() });
const body = <T extends z.ZodType>(schema: T) => ({
  required: true as const,
  content: { "application/json": { schema } },
});

/**
 * What an external agent's adapter calls (ADR 0357, `docs/external-agents.md`), `/api/external-agent/v1/*`: bearer `agx_` tokens only, never
 * a session cookie. It only takes the turns of its one agent and answers them: it can't read a conversation, post
 * where nobody asked, or act for a person.
 */
export function registerExternalAgentApi(api: OpenAPIHono, deps: AppDeps) {
  api.openAPIRegistry.registerComponent("securitySchemes", "externalAgentToken", {
    type: "http",
    scheme: "bearer",
    description: "An external agent's token (`agx_…`), shown once when it is connected.",
  });
  const engine = { db: deps.db, pubsub: deps.adapters.pubsub };
  const v1 = new OpenAPIHono<Env>({ defaultHook: validationHook<Env>() });
  v1.use("*", bodyLimit({ maxSize: MAX_BODY, onError: (c) => apiError(c, 413, "too_large", "Body too large") }));
  v1.use("*", async (c, next) => {
    const agent = await authenticateExternalAgent(deps.db, c.req.header("authorization"));
    const limiter = deps.adapters.rateLimiter;
    const used = agent
      ? await limiter.consume(`external-agent:${agent.agentId}`, RATE.callsMinute)
      : await limiter.consume(
          `external-agent:bad-token:${requestLimitIp(c.req.raw.headers, deps.config.TRUSTED_PROXIES)}`,
          RATE.badTokenMinute,
        );
    if (!used.allowed) {
      c.header("retry-after", String(retryInSeconds(used.resetAt)));
      return apiError(c, 429, "rate_limited", "Too many requests");
    }
    if (!agent) {
      c.header("www-authenticate", 'Bearer error="invalid_token"');
      return apiError(c, 401, "unauthorized", "Send an external agent's token: Authorization: Bearer agx_…");
    }
    c.set("agent", agent);
    await next();
  });
  v1.onError((error, c) => {
    if (error instanceof TooManyError) c.header("retry-after", String(error.params?.retryAfter ?? 60));
    const known = domainErrorResponse(error, c);
    if (known) return known;
    deps.log?.error("external agent api failed", { path: c.req.path, error });
    return apiError(c, 500, "internal_error", "Something went wrong in agentes.chat. Try again in a moment.");
  });
  /** The adapter must use its current session. */
  const holder = (agent: ExternalPrincipal, epoch: number) => {
    if (agent.epoch !== epoch) throw sessionReplaced();
    return agent;
  };
  const tags = ["External agents"];

  v1.openapi(
    createRoute({
      method: "post",
      path: "/session",
      tags,
      security,
      summary: "Start a session and replace the previous adapter session",
      request: { body: body(z.object({ client: z.string().max(EXTERNAL_AGENT_LIMITS.client).optional() })) },
      responses: {
        200: json(
          z.object({
            contract: z.literal(EXTERNAL_CONTRACT).openapi({ description: "The contract's version." }),
            epoch: z.number().int(),
            lease_seconds: z.number().int(),
            agent: z.object({ id: z.string(), name: z.string(), handle: z.string() }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const s = await openExternalSession(deps.db, c.get("agent"), c.req.valid("json").client ?? null);
      return c.json(
        { contract: EXTERNAL_CONTRACT, epoch: s.epoch, lease_seconds: s.leaseSeconds, agent: s.agent },
        200,
      );
    },
  );
  v1.openapi(
    createRoute({
      method: "post",
      path: "/turns/claim",
      tags,
      security,
      summary: "Take the next turn, waiting for one",
      request: {
        body: body(
          Session.extend({
            wait_seconds: z
              .number()
              .int()
              .min(0)
              .max(EXTERNAL_CLAIM_WAIT_MS / 1000)
              .optional(),
          }),
        ),
      },
      responses: { 200: json(z.object({ turn: Turn.nullable() })), ...errors },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const turn = await claimExternalTurn(engine, holder(c.get("agent"), input.epoch), {
        waitMs: (input.wait_seconds ?? 0) * 1000,
        signal: c.req.raw.signal,
      });
      if (!turn) return c.json({ turn: null }, 200);
      return c.json(
        {
          turn: {
            id: turn.id,
            state: turn.state,
            attempt: turn.attempt,
            conversation: {
              id: turn.conversation.id,
              kind: turn.conversation.kind,
              thread_id: turn.conversation.threadId,
              name: turn.conversation.name,
            },
            messages: turn.messages.map(({ createdAt, ...m }) => ({ ...m, created_at: createdAt })),
            reply_message_id: turn.replyMessageId,
          },
        },
        200,
      );
    },
  );
  v1.openapi(
    createRoute({
      method: "post",
      path: "/turns/{turnId}/heartbeat",
      tags,
      security,
      summary: "Keep a turn while working on it",
      request: { params: TurnParams, body: body(Session) },
      responses: {
        200: json(
          z.object({
            open: z.boolean().openapi({ description: "False: somebody stopped it, or it ended. Stop working on it." }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const agent = holder(c.get("agent"), c.req.valid("json").epoch);
      return c.json(await beatExternalTurn(deps.db, agent, c.req.valid("param").turnId), 200);
    },
  );
  v1.openapi(
    createRoute({
      method: "post",
      path: "/turns/{turnId}/reply",
      tags,
      security,
      summary: "Post the turn's reply, once",
      description: "Sent again, it posts nothing and returns the message already there (`duplicate`).",
      request: {
        params: TurnParams,
        body: body(Session.extend({ text: z.string().trim().min(1).max(EXTERNAL_AGENT_LIMITS.text) })),
      },
      responses: { 200: json(z.object({ message_id: z.string(), duplicate: z.boolean() })), ...errors },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const agent = holder(c.get("agent"), input.epoch);
      const posted = await replyExternalTurn(engine, agent, c.req.valid("param").turnId, input.text);
      return c.json({ message_id: posted.messageId, duplicate: posted.duplicate }, 200);
    },
  );
  v1.openapi(
    createRoute({
      method: "post",
      path: "/turns/{turnId}/ack",
      tags,
      security,
      summary: "Confirm that the adapter recorded the reply",
      request: { params: TurnParams, body: body(Session) },
      responses: { 200: json(z.object({ ok: z.literal(true) })), ...errors },
    }),
    async (c) => {
      await ackExternalTurn(deps.db, holder(c.get("agent"), c.req.valid("json").epoch), c.req.valid("param").turnId);
      return c.json({ ok: true as const }, 200);
    },
  );
  v1.openapi(
    createRoute({
      method: "post",
      path: "/turns/{turnId}/fail",
      tags,
      security,
      summary: "End the turn with no reply",
      request: {
        params: TurnParams,
        body: body(
          Session.extend({
            reason: z.enum(["failed", "not_allowed"]),
            detail: z.string().max(EXTERNAL_AGENT_LIMITS.detail).optional(),
          }),
        ),
      },
      responses: { 200: json(z.object({ ok: z.literal(true) })), ...errors },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const agent = holder(c.get("agent"), input.epoch);
      await failExternalTurn(engine, agent, c.req.valid("param").turnId, input.reason, input.detail);
      return c.json({ ok: true as const }, 200);
    },
  );
  api.route("/external-agent/v1", v1);
}
