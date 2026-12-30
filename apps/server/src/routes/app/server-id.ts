import { NotFoundError, pinnedOwner, type ServerCalls } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, requireSession, security } from "./context";

const tags = ["System"];

const ServerId = z
  .object({
    id: z.uuid().openapi({ description: "This server's id at agentes.chat. It opens nothing by itself." }),
    waiting: z.boolean().openapi({
      description:
        "The id was copied in the last 7 days and agentes.chat hasn't turned calls on for this server. While true, a page showing the id asks with `POST /server-id/check` as it opens and then once a minute.",
    }),
    outdated: z.boolean().openapi({
      description:
        "agentes.chat turned calls on for this server, but the server is too old for them: they stay off until it is updated.",
    }),
  })
  .openapi("ServerId");

const notFound =
  "404 for everyone but the installation's owner (its first account), on agentes.chat itself, with `CALLS_SERVICE_URL` empty and with a voice service of the server's own.";

/** The id by which agentes.chat turns calls on for this server (ADR 0298), for the installation's owner alone. */
export function serverIdRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/server-id/*", requireSession(deps.auth));

  const ownerOnly = async (userId: string): Promise<ServerCalls> => {
    const calls = deps.extras?.serverCalls;
    if (!calls || (await pinnedOwner(deps.db)) !== userId) throw new NotFoundError();
    return calls;
  };
  const responses = { 200: json(ServerId), 401: errors[401], 404: errors[404] };

  app.openapi(
    createRoute({
      method: "get",
      path: "/server-id",
      tags,
      summary: "This server's id, made the first time it is asked for",
      description: `${notFound} Before agentes.chat turned calls on for this server, nothing leaves it.`,
      security,
      responses,
    }),
    async (c) => c.json(await (await ownerOnly(c.get("user").id)).view(), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/server-id/copied",
      tags,
      summary: "The owner copied the id, with the button or by hand",
      description: `${notFound} From here the server asks agentes.chat by itself whether it has calls: now, each minute for an hour, then every 15 minutes, until a yes or for 7 days, which another copy starts again. With calls on, it asks nothing.`,
      security,
      responses,
    }),
    async (c) => c.json(await (await ownerOnly(c.get("user").id)).copied(), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/server-id/check",
      tags,
      summary: "Ask agentes.chat now whether this server has calls",
      description: `${notFound} Asks nothing unless \`waiting\`.`,
      security,
      responses,
    }),
    async (c) => c.json(await (await ownerOnly(c.get("user").id)).check(), 200),
  );

  return app;
}
