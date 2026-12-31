import { requireTwoStep, twoStepPolicy } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { twoStepAccount } from "../../two-step";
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

const tags = ["Account"];
const Code = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .openapi({ description: "The authenticator app's 6 digits or, once it is on, a recovery code (which is spent)." });
const Codes = z.object({
  codes: z.array(z.string()).openapi({
    description: "Recovery codes, each good once in place of the app's code. Never answered again.",
    example: ["K7Q4-ZP2M"],
  }),
});
const Policy = z.object({
  required: z.boolean(),
  missing: z.number().int().openapi({ description: "People in the workspace who have no two-step sign-in yet." }),
});

/** Two-step sign-in (ADR 0352): the person's own, and an owner asking it of everybody in a workspace. */
export function twoStepRoutes(deps: AppDeps) {
  const { db, config } = deps;
  const app = createAppRouter(deps);
  const mine = () =>
    twoStepAccount(
      deps.auth,
      { db, publicUrl: config.PUBLIC_URL, emailDelivers: deps.adapters.email.delivers === true },
      deps.adapters.rateLimiter,
      config,
    );
  const session = requireSession(deps.auth);
  for (const path of ["/me/two-step", "/me/two-step/*", "/organizations/:orgId/two-step"]) app.use(path, session);

  app.openapi(
    createRoute({
      method: "get",
      path: "/me/two-step",
      tags,
      security,
      summary: "Your two-step sign-in",
      responses: {
        200: json(
          z.object({
            on: z.boolean(),
            codesLeft: z.number().int().openapi({ description: "Recovery codes not used yet." }),
            offAt: z.string().nullable().openapi({
              description:
                "Someone signing in said they lost the app and the recovery codes: it goes off then, unless `POST /me/two-step/keep`.",
            }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => c.json(await mine().state(c.get("user").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/me/two-step",
      tags,
      security,
      summary: "Start setting up two-step sign-in",
      description:
        "A secret for an authenticator app; nothing asks for it until `POST /me/two-step/confirm`. 409 `two_step.on` when it is on, 403 `two_step.confirm_email` on a server that sends email until your address is confirmed. After 10 minutes signed in it takes proof that it's you: the `password` (403 `reauth.password` without it or wrong, 429 `two_step.tries` after 5 in 15 minutes), or for an account with none the `code` emailed by `POST /me/two-step/code` (403 `reauth.code` without it), or on a server that sends no email a new sign-in (403 `reauth.sign_in`).",
      request: {
        body: body(z.object({ password: z.string().min(1).max(128).optional(), code: Code.optional() })),
      },
      responses: {
        200: json(
          z.object({
            uri: z.string().openapi({ description: "`otpauth://…`, to show as a QR code or open on the phone." }),
            secret: z.string().openapi({ description: "The same secret, to type." }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => c.json(await mine().start(c.get("user"), c.req.raw.headers, c.req.valid("json")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/me/two-step/code",
      tags,
      security,
      summary: "Email yourself the code that setting up two-step sign-in takes",
      description:
        "Only for an account with no password, on a server that sends email. 429 `reauth.code_wait` with `retryIn`.",
      responses: { 200: json(z.object({ email: z.string(), resendIn: z.number().int() })), ...errors },
    }),
    async (c) => c.json(await mine().sendCode(c.get("user").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/me/two-step/confirm",
      tags,
      security,
      summary: "Turn on two-step sign-in with the app's first code",
      description:
        "400 `two_step.code_wrong`, 429 `two_step.tries` after 5 wrong ones in 15 minutes, 409 `two_step.start_again` with nothing set up. The email and the audit log of your workspaces say it.",
      request: { body: body(z.object({ code: Code })) },
      responses: { 200: json(Codes), ...errors },
    }),
    async (c) => c.json({ codes: await mine().confirm(c.get("user").id, c.req.valid("json").code) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/me/two-step/codes",
      tags,
      security,
      summary: "New recovery codes, in place of the old ones",
      request: { body: body(z.object({ code: Code })) },
      responses: { 200: json(Codes), ...errors },
    }),
    async (c) => c.json({ codes: await mine().newCodes(c.get("user").id, c.req.valid("json").code) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/me/two-step/off",
      tags,
      security,
      summary: "Turn off two-step sign-in",
      description: "Only with a code: a session alone, or the password, never turns it off.",
      request: { body: body(z.object({ code: Code })) },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      await mine().off(c.get("user").id, c.req.valid("json").code);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/me/two-step/keep",
      tags,
      security,
      summary: "Keep two-step sign-in on",
      description: "Undoes a “lost my app and recovery codes” that was about to turn it off (`offAt`).",
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      await mine().keep(c.get("user").id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/two-step",
      tags: ["Organization"],
      security,
      summary: "Whether the workspace asks everybody for two-step sign-in (owners)",
      request: { params: OrgParams },
      responses: { 200: json(Policy), ...errors },
    }),
    async (c) => c.json(await twoStepPolicy(db, c.get("user").id, c.req.valid("param").orgId), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/two-step",
      tags: ["Organization"],
      security,
      summary: "Ask everybody in the workspace for two-step sign-in, or stop (owners)",
      description:
        "The apps lead whoever has none to set it up when they next open the workspace (`twoStepRequired` in `GET /me`); nobody loses access and nothing here is refused to them. 409 `two_step.yours_first` until the owner has it.",
      request: { params: OrgParams, body: body(z.object({ required: z.boolean() })) },
      responses: { 200: json(Policy), ...errors },
    }),
    async (c) =>
      c.json(await requireTwoStep(db, c.get("user").id, c.req.valid("param").orgId, c.req.valid("json").required), 200),
  );

  return app;
}
