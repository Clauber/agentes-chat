import { CAR_ROWS, CAR_ROWS_MAX, carSnapshotOf, heardInCar, pushLocale } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, body, createAppRouter, errors, json, noContent, requireSession, security } from "./context";

const CarRow = z
  .object({
    id: z.string().openapi({ description: "The same while the row is about the same thing." }),
    kind: z.enum(["call", "agent", "person"]),
    orgId: z.uuid(),
    orgName: z.string().openapi({ description: "The workspace it is in." }),
    channelId: z.uuid().nullable().openapi({
      description: "The conversation the call is in. Null: you have none with them yet, and calling opens it.",
    }),
    whoId: z.string().nullable().openapi({ description: "The agent or person called; null for a call going on." }),
    name: z.string(),
    line: z.string().openapi({ description: "What they do, or how many are in the call; never what a message says." }),
    look: z.object({ color: z.string(), eyes: z.string(), accessory: z.string() }).nullable(),
    photo: z.string().nullable().openapi({
      description: "A photo: an app path (`/api/app/avatars/…`, read with the session) or an outside address.",
    }),
  })
  .openapi("CarRow");

/**
 * The person's car: what an app says from there (ADR 0354), where what they answer goes through the chat's own route,
 * marked `aloud`; and whom an iPhone offers to call there, and Siri by name (ADR 0356).
 */
export function carRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/car", requireSession(deps.auth));
  app.use("/car/*", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "get",
      path: "/car",
      tags: ["Car"],
      security,
      summary: "Who you can call from your car, and the calls going on",
      description:
        "In every workspace of yours that has calls, worded in the request's `Accept-Language`, whoever you talked to last first.",
      request: {
        query: z.object({
          rows: z.coerce.number().int().min(1).max(CAR_ROWS_MAX).default(CAR_ROWS).openapi({
            description: "At most how many of each.",
          }),
        }),
      },
      responses: {
        200: json(
          z.object({
            v: z.literal(1),
            available: z.boolean().openapi({ description: "Calls are on in a workspace of yours." }),
            live: z.array(CarRow),
            agents: z.array(CarRow),
            people: z.array(CarRow),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const locale = pushLocale(...(c.req.header("accept-language") ?? "").split(",").map((t) => t.split(";")[0]));
      const online = (orgId: string) => deps.adapters.presence.online(orgId);
      const calls = deps.extras?.calls ?? null;
      const { rows } = c.req.valid("query");
      return c.json(await carSnapshotOf(deps.db, calls, c.get("user").id, locale, { online, rows }), 200);
    },
  );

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
