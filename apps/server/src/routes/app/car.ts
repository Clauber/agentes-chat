import { heardInCar } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, body, createAppRouter, errors, noContent, requireSession, security } from "./context";

/**
 * What an app says from the person's car (ADR 0354). What they answer there goes through the chat's own route, marked
 * `aloud`.
 */
export function carRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/car/*", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "post",
      path: "/car/heard",
      tags: ["Car"],
      security,
      summary: "A push was heard in your car, or answered there",
      description:
        "Your conversation is read up to that message. Answers that came after it, which your phone heard nothing of, are pushed now.",
      request: {
        body: body(z.object({ orgId: z.uuid(), notificationId: z.uuid(), messageId: z.uuid() })),
      },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { db, adapters } = deps;
      await heardInCar({ db, pubsub: adapters.pubsub }, c.get("user").id, c.req.valid("json"));
      return c.body(null, 204);
    },
  );

  return app;
}
