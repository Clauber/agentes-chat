import type { MediaInput, VoiceService } from "@agenteschat/adapters";
import { VoiceServiceError } from "@agenteschat/adapters";
import { safeEqual } from "@agenteschat/engine";
import { z } from "@hono/zod-openapi";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";
import { apiBodyLimit } from "../http/body-limit";
import { CallMediaRequest, CallPace } from "../routes/app/call-schemas";

/** Text of core's, cut where it is too long: a long title or role is no reason to refuse a call. */
const cut = (max: number) => z.string().transform((text) => text.slice(0, max));
const Identity = z.string().regex(/^[ur]:[A-Za-z0-9_-]{1,64}$/);
const Permissions = z.object({ audio: z.boolean(), video: z.boolean(), screen: z.boolean() });
const Agent = z.object({
  agentId: z.uuid(),
  name: cut(200),
  role: cut(500),
  voiceId: z.string().max(200).nullable(),
  voiceSource: z.enum(["auto", "chosen"]),
  voiceHint: z.enum(["feminine", "masculine"]),
  takenVoiceIds: z.array(z.string()),
  look: z.enum(["calm", "natural", "expressive"]),
  pace: CallPace,
  locale: cut(16),
});
const Now = z.object({
  step: cut(2000).nullable().optional(),
  page: z
    .object({ title: cut(2000), host: cut(500) })
    .nullable()
    .optional(),
  paused: z
    .object({ on: z.enum(["control", "question", "approval", "other"]), text: cut(4000).nullable() })
    .nullable()
    .optional(),
  fresh: z.literal(true).optional(),
  pace: CallPace.optional(),
});
const json = <T extends z.ZodType>(schema: T) =>
  validator("json", (value, c) => {
    const parsed = schema.safeParse(value);
    return parsed.success ? parsed.data : c.json({ error: "invalid_input" }, 400);
  });

export function createVoiceApp(service: VoiceService, token: string) {
  const app = new Hono<{ Variables: { orgId: string } }>();
  app.use("*", async (c, next) => {
    if (c.req.path === "/v1/health") return next();
    const header = c.req.header("authorization") ?? "";
    if (!safeEqual(header.startsWith("Bearer ") ? header.slice(7).trim() : "", token))
      return c.json({ error: "unauthorized" }, 401);
    await next();
  });
  app.use("*", apiBodyLimit);
  app.use("/v1/calls/*", async (c, next) => {
    const orgId = c.req.header("x-agentes-org");
    if (!orgId || !z.uuid().safeParse(orgId).success) return c.json({ error: "forbidden" }, 403);
    c.set("orgId", orgId);
    await next();
  });
  app.onError((error, c) => {
    if (error instanceof HTTPException && error.status === 400) return c.json({ error: "invalid_input" }, 400);
    if (error instanceof VoiceServiceError)
      return c.json(
        { error: error.code ?? "voice_failed" },
        error.status === 403 ? 403 : error.status === 404 ? 404 : error.status === 409 ? 409 : 400,
      );
    return c.json({ error: "internal_error" }, 500);
  });
  const org = (c: { get(key: "orgId"): string }) => c.get("orgId");
  const base = "/v1/calls/:callId";
  app.get("/v1/health", async (c) => c.json(await service.health()));
  app.get("/v1/config", async (c) => c.json(await service.config()));
  app.post(
    "/v1/calls",
    json(z.object({ callId: z.uuid(), orgId: z.uuid(), kind: z.enum(["dm", "channel"]), title: cut(200) })),
    async (c) => {
      const input = c.req.valid("json");
      if (c.req.header("x-agentes-org") !== input.orgId) return c.json({ error: "forbidden" }, 403);
      await service.createCall(input);
      return c.json({ ok: true });
    },
  );
  app.get(base, async (c) => {
    const people = await service.people(org(c), c.req.param("callId"));
    return c.json({ people });
  });
  app.delete(base, async (c) => {
    const state = await service.endCall(org(c), c.req.param("callId"));
    return state === "gone" ? c.json({ error: "not_found" }, 404) : c.json({ ok: true });
  });
  app.post(
    `${base}/tokens`,
    json(
      z.object({
        identity: Identity,
        name: cut(200),
        kind: z.enum(["person", "recorder"]),
        publish: Permissions,
      }),
    ),
    async (c) => c.json(await service.token(org(c), c.req.param("callId"), c.req.valid("json"))),
  );
  app.post(
    `${base}/media`,
    json(
      z.object({
        identity: Identity,
        name: cut(200),
        locale: cut(16).optional(),
        publish: Permissions,
        request: CallMediaRequest,
      }),
    ),
    async (c) => c.json(await service.media(org(c), c.req.param("callId"), c.req.valid("json") as MediaInput)),
  );
  app.post(`${base}/agents`, json(Agent), async (c) =>
    c.json(await service.addAgent(org(c), c.req.param("callId"), c.req.valid("json"))),
  );
  app.delete(`${base}/agents/:agentId`, async (c) => {
    await service.removeAgent(org(c), c.req.param("callId"), c.req.param("agentId"));
    return c.json({ ok: true });
  });
  app.post(`${base}/agents/:agentId/quiet`, json(z.object({ quiet: z.boolean() })), async (c) => {
    await service.quietAgent(org(c), c.req.param("callId"), c.req.param("agentId"), c.req.valid("json").quiet);
    return c.json({ ok: true });
  });
  app.post(`${base}/agents/:agentId/screen`, json(z.object({ on: z.boolean() })), async (c) => {
    await service.shareAgent(org(c), c.req.param("callId"), c.req.param("agentId"), c.req.valid("json").on);
    return c.json({ ok: true });
  });
  app.post(`${base}/agents/:agentId/now`, json(Now), async (c) => {
    await service.agentNow(org(c), c.req.param("callId"), c.req.param("agentId"), c.req.valid("json"));
    return c.json({ ok: true });
  });
  app.post(
    `${base}/agents/:agentId/say`,
    json(
      z.object({
        // Refused, core writes it in the chat whole.
        text: z.string().max(4000),
        voiceId: z.string().max(200).optional(),
        unposted: z.boolean().optional(),
        askedBy: z
          .string()
          .regex(/^u:[A-Za-z0-9_-]{1,64}$/)
          .optional(),
      }),
    ),
    async (c) => {
      const { text, voiceId, ...options } = c.req.valid("json");
      await service.say(org(c), c.req.param("callId"), c.req.param("agentId"), text, voiceId, options);
      return c.json({ ok: true });
    },
  );
  app.delete(`${base}/people/:identity`, async (c) => {
    await service.removePerson(org(c), c.req.param("callId"), c.req.param("identity"));
    return c.json({ ok: true });
  });
  app.post(`${base}/people/:identity/mute`, async (c) => {
    await service.mutePerson(org(c), c.req.param("callId"), c.req.param("identity"));
    return c.json({ ok: true });
  });
  app.get("/v1/voices", async (c) => c.json(await service.voices(c.req.header("x-agentes-org") ?? "")));
  app.get("/v1/voices/:voiceId/preview", async (c) => {
    const pace = CallPace.safeParse(c.req.query("pace") ?? "normal");
    if (!pace.success) return c.json({ error: "invalid_input" }, 400);
    const sample = await service.preview(
      c.req.header("x-agentes-org") ?? "",
      c.req.param("voiceId"),
      (c.req.query("lang") ?? "en").slice(0, 16),
      pace.data,
    );
    return sample
      ? new Response(sample.body, { headers: { "content-type": sample.contentType } })
      : c.json({ error: "not_found" }, 404);
  });
  return app;
}
