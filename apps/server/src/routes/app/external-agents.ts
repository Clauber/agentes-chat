import {
  connectExternalAgent,
  listExternalAgents,
  NEW_AGENT_DEFAULTS,
  revokeExternalAgentToken,
  rotateExternalAgentToken,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const ExternalAgent = z
  .object({
    agentId: z.string(),
    name: z.string(),
    handle: z.string(),
    tokenHint: z.string().nullable().openapi({ description: "The live token's last four characters; null: revoked." }),
    tokenCreatedAt: z.string().nullable(),
    client: z.string().nullable().openapi({ description: "What its adapter said it is." }),
    lastSeenAt: z.string().nullable(),
    createdAt: z.string(),
    archived: z.boolean(),
  })
  .openapi("ExternalAgent");
/** The token (`agx_…`) is never readable again. */
const WithToken = z.object({ agent: ExternalAgent, token: z.string() });

/** External agents (ADR 0357): who may `manage_connectors` connects one, changes its token or disconnects it. */
export function externalAgentRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const engine = { db: deps.db, pubsub: deps.adapters.pubsub };
  const AgentParams = OrgParams.extend({ agentId: z.uuid() });
  const tags = ["External agents"];

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/external-agents",
      tags,
      security,
      summary: "The workspace's external agents and their connections",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ agents: z.array(ExternalAgent) })), ...errors },
    }),
    async (c) =>
      c.json({ agents: await listExternalAgents(deps.db, c.get("user").id, c.req.valid("param").orgId) }, 200),
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/external-agents",
      tags,
      security,
      summary: "Connect an agent that already runs in its own program",
      request: {
        params: OrgParams,
        body: body(
          z
            .object({
              name: z.string().trim().min(1).max(80),
              handle: z.string().trim().min(1).max(40),
              description: z.string().max(500).optional(),
              audienceMode: z.enum(["everyone", "owner"]).optional(),
            })
            .strict(),
        ),
      },
      responses: { 201: json(WithToken), ...errors },
    }),
    async (c) => {
      const made = await connectExternalAgent(
        engine,
        c.get("user").id,
        c.req.valid("param").orgId,
        c.req.valid("json"),
        NEW_AGENT_DEFAULTS,
      );
      return c.json(made, 201);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/external-agents/{agentId}/token",
      tags,
      security,
      summary: "A new token; the old one stops working at once",
      request: { params: AgentParams },
      responses: { 200: json(WithToken), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await rotateExternalAgentToken(engine, c.get("user").id, orgId, agentId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/external-agents/{agentId}/token",
      tags,
      security,
      summary: "Disconnect it: its token stops working and what waited for it ends",
      request: { params: AgentParams },
      responses: { 200: json(z.object({ agent: ExternalAgent })), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json({ agent: await revokeExternalAgentToken(engine, c.get("user").id, orgId, agentId) }, 200);
    },
  );
  return app;
}
