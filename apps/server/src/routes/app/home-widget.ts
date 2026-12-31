import {
  homeTeam,
  homeWidgetKey,
  homeWidgetReader,
  homeWidgetSession,
  isValidTimeZone,
  pushLocale,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { sessionOf } from "../../auth";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, createAppRouter, errors, json, requireSession, security } from "./context";

const tags = ["Home Screen widget"];

/** Per session: a few widgets of a few sizes, each read every quarter of an hour and whenever a push arrives. */
const READS = { limit: 120, windowMs: 600_000 };

/** One larger or smaller than a widget is drawn as the nearest there is: the phone fits it to its place. */
const Side = z.coerce
  .number()
  .int()
  .positive()
  .transform((side) => Math.min(1200, Math.max(80, side)));

const HomeTeamScene = z
  .object({
    cells: z.string().openapi({
      description:
        "A PNG, base64, one pixel per drawn pixel: enlarge it whole, with no smoothing, to `width` × `height`.",
    }),
    width: z.number(),
    height: z.number(),
    ink: z.string().openapi({ description: 'The words\' ink, "#rrggbb".' }),
    room: z.number().openapi({ description: "How wide the words may be, in points, from 16 points at the left." }),
    faces: z
      .array(z.object({ face: z.string(), x: z.number(), y: z.number(), width: z.number(), height: z.number() }))
      .openapi({ description: "Who stands in it, over the picture: a name in `faces` and where it goes, in points." }),
  })
  .openapi("HomeTeamScene");

const HomeTeam = z
  .object({
    v: z.literal(1),
    at: z.number().openapi({ description: "When it was read, ms since the epoch." }),
    next: z.number().openapi({ description: "In how many seconds another read is worth it." }),
    moments: z
      .array(
        z.object({
          from: z.number().openapi({ description: "From when it shows, ms since the epoch, until the next one." }),
          title: z.string(),
          line: z.string(),
          lines: z.number().openapi({ description: "How many lines `line` may take (1 or 2)." }),
          url: z.string().openapi({ description: "Where a tap goes: a link of the app's own." }),
          scene: z
            .string()
            .openapi({ description: "Its picture's name, in `scenes` unless the phone said it has it." }),
          night: z.string().optional().openapi({
            description: "With `night=1`: the name of the same picture by night, when `scene` is of another light.",
          }),
        }),
      )
      .openapi({ description: "What to show through the next day, by the phone's own clock, with no other read." }),
    scenes: z.record(z.string(), HomeTeamScene),
    faces: z.record(z.string(), z.string()).openapi({ description: "Agents' pictures: a PNG each, base64." }),
  })
  .openapi("HomeTeam");

/**
 * The widget on a phone's Home Screen while no dashboard widget was put there (ADR 0307, addendum of 2026-12-30): the
 * app asks for a key with its session, and the widget, which the system wakes with the app closed, reads with it.
 */
export function homeWidgetRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  const secret = deps.config.AGENTES_SECRET;
  app.use("/home-widget/key", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "post",
      path: "/home-widget/key",
      tags,
      security,
      summary: "The key your phone's Home Screen widget reads your team with",
      description:
        "Opens `GET /api/app/home-widget/team` and nothing else, and ends with the session that asked for it. The same session always gets the same one.",
      responses: { 200: json(z.object({ key: z.string() })), ...errors },
    }),
    async (c) => {
      const session = await sessionOf(deps.auth, c.req.raw.headers);
      if (!session) return apiError(c, 401, "unauthorized", "Sign in to continue");
      c.header("Cache-Control", "private, no-store");
      return c.json({ key: homeWidgetKey(secret, session.session.id) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/home-widget/team",
      tags,
      security: [{ homeWidget: [] }],
      summary: "What your phone's Home Screen widget shows of your agents: who is at work and who waits on you",
      description:
        "Worded in the request's `Accept-Language` and drawn at the widget's size, for the next 24 hours: what it says fades as the read ages, and its light follows the time in `tz`.",
      request: {
        query: z.object({
          w: Side.openapi({ description: "The widget's width, in points." }),
          h: Side.openapi({ description: "Its height." }),
          tz: z.string().max(64).optional().openapi({ description: "The phone's time zone (IANA); UTC without one." }),
          have: z
            .string()
            .max(2000)
            .regex(/^[\da-f,]*$/)
            .optional()
            .openapi({ description: "Names of scenes and faces the phone keeps, by commas: they are left out." }),
          night: z.enum(["1"]).optional().openapi({
            description: "Each picture by night as well, for a Home Screen that draws widgets in one color over glass.",
          }),
        }),
      },
      responses: { 200: json(HomeTeam), ...errors, 429: errorResponse("Too many requests") },
    }),
    async (c) => {
      c.header("Cache-Control", "private, no-store");
      const given = /^Bearer (\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1] ?? "";
      const sessionId = homeWidgetSession(secret, given);
      if (sessionId) {
        const limit = await deps.adapters.rateLimiter.consume(`home-widget:${sessionId}`, READS);
        if (!limit.allowed) return apiError(c, 429, "rate_limited", "Slow down");
      }
      const userId = sessionId && (await homeWidgetReader(deps.db, sessionId));
      if (!userId) return apiError(c, 401, "unauthorized", "This key no longer works");
      const { w, h, tz, have, night } = c.req.valid("query");
      const team = await homeTeam(deps.db, userId, {
        locale: pushLocale(...(c.req.header("accept-language") ?? "").split(",").map((t) => t.split(";")[0])),
        timeZone: tz && isValidTimeZone(tz) ? tz : "UTC",
        width: w,
        height: h,
        have: new Set(have?.split(",")),
        night: night === "1",
      });
      return c.json(team, 200);
    },
  );

  return app;
}
