import {
  blockPerson,
  FEEDBACK_PER_HOUR,
  feedbackDestination,
  listPersonBlocks,
  MESSAGE_REPORT_REASONS,
  type MessageReportReason,
  NotFoundError,
  reportMessage,
  requireActiveMembership,
  unblockPerson,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { version } from "../../version";
import {
  type AppDeps,
  body,
  createAppRouter,
  errors,
  json,
  noContent,
  OrgParams,
  requireSession,
  security,
} from "./context";

/** Reporting a message and blocking a person (ADR 0347). */
export function moderationRoutes(deps: AppDeps) {
  const { db, adapters } = deps;
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const BlockParams = OrgParams.extend({ userId: z.string().min(1).max(200) });

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/messages/{messageId}/report",
      tags: ["Messages"],
      security,
      summary: "Report a message to whoever runs the server",
      description:
        "Of a person or an agent, never one's own. It goes as an email to the server's feedback address, else to the agentes.chat team (`auth-config`'s `feedback` says whether there is one, `feedbackRelay` which): the message's words as stored here, the reporter's name and address, the ids. The author and the workspace's administrators aren't told. 404 for a message the person can't read, and on a server with nowhere to send it.",
      request: {
        params: OrgParams.extend({ messageId: z.uuid() }),
        body: body(
          z.object({
            reason: z.enum(Object.keys(MESSAGE_REPORT_REASONS) as [MessageReportReason, ...MessageReportReason[]]),
          }),
        ),
      },
      responses: { 204: noContent[204], ...errors, 429: errorResponse("Too many reports (`rate_limited`)") },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      const { id, name, email } = c.get("user");
      const to = feedbackDestination(deps.config);
      if (!to) throw new NotFoundError("This server takes no reports");
      const limit = await adapters.rateLimiter.consume(`message-report:${id}`, FEEDBACK_PER_HOUR);
      if (!limit.allowed) return apiError(c, 429, "rate_limited", "Slow down");
      await reportMessage(db, {
        to,
        version,
        orgId,
        messageId,
        reason: c.req.valid("json").reason,
        reporter: { id, name, email },
      });
      deps.wakeWorkers?.();
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/me/blocks",
      tags: ["Members"],
      security,
      summary: "The people you blocked in this workspace, the latest first",
      description: "Yours alone: nothing here, or anywhere, tells a person that someone blocked them.",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ userIds: z.array(z.string()) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const me = c.get("user").id;
      await requireActiveMembership(db, me, orgId);
      return c.json({ userIds: await listPersonBlocks(db, orgId, me) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/me/blocks/{userId}",
      tags: ["Members"],
      security,
      summary: "Block a person in this workspace",
      description:
        "Neither writes to the other in their direct conversation nor calls them (403 `dm.unavailable`, the same for both), and nothing they write or react notifies you. They aren't told.",
      request: { params: BlockParams },
      responses: { ...noContent, ...errors },
    }),
    async (c) => {
      const { orgId, userId } = c.req.valid("param");
      const me = c.get("user").id;
      await requireActiveMembership(db, me, orgId);
      await blockPerson(db, orgId, me, userId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/me/blocks/{userId}",
      tags: ["Members"],
      security,
      summary: "Unblock a person",
      request: { params: BlockParams },
      responses: { ...noContent, ...errors },
    }),
    async (c) => {
      const { orgId, userId } = c.req.valid("param");
      const me = c.get("user").id;
      await requireActiveMembership(db, me, orgId);
      await unblockPerson(db, orgId, me, userId);
      return c.body(null, 204);
    },
  );
  return app;
}
