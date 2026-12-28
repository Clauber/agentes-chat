import assert from "node:assert/strict";
import { eq, schema } from "../../../packages/db/src";
import { grantScopes, setApprovalWording } from "../../../packages/engine/src";
import type { ModelRequest } from "../../../packages/providers/src";
import type { FakeReply } from "../../../packages/providers/src/fake";
import { approvalWording } from "../../server/src/approval-words";
import { browser, createTestServer, seedOrg, signUp } from "../../server/test/harness";
import { launch } from "./launch";
import { sidePanel } from "./panel";

export type Mate = { name: string; role: string; color: string; accessory?: string };

/**
 * A workspace with these agents on this browser, its server, and the extension's panel open beside `url`: everything is
 * real but what each model answers. `reply` says that, for the agent it is asked for.
 */
export async function team<T extends Mate>(
  crew: T[],
  reply: (agent: T, req: ModelRequest) => FakeReply,
  port = Number(process.env.EXTENSION_TEST_PORT ?? 49785),
) {
  const origin = `http://127.0.0.1:${port}`;
  setApprovalWording(approvalWording);
  const t = await createTestServer({
    env: { ALLOW_SIGNUP: "true", PUBLIC_URL: origin },
    reply: (req: ModelRequest) => {
      const system = typeof req.system === "string" ? req.system : req.system.map((b) => b.text).join("\n");
      const agent = crew.find((a) => new RegExp(`You are ${a.name}\\b`).test(system));
      // The judges' and the summaries' questions carry no tools of a turn. One a watched page woke has no browser in it.
      const turn = req.tools?.some((x) => x.name === "personal_browser" || x.name === "web_fetch");
      if (!agent || !turn) return { chunks: ["OK"] };
      return reply(agent, req);
    },
  });
  const owner = browser(t, origin);
  await signUp(owner, "ada@example.com");
  const { orgId, agentId } = await seedOrg(owner);
  const api = `/api/app/organizations/${orgId}`;
  const [model] = await t.db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
  const agentIds: string[] = [];
  for (const { name, role, color, accessory = "none" } of crew) {
    const json = {
      name,
      handle: name.toLowerCase(),
      role,
      model: "claude-sonnet-5-5",
      credentialId: model?.credentialId,
      appearance: { color, eyes: "round", accessory },
    };
    const made = await owner(`${api}/agents`, { json });
    assert.equal(made.status, 201, await made.clone().text());
    agentIds.push(((await made.json()) as { id: string }).id);
  }
  for (const id of agentIds) await grantScopes(t.db, orgId, id, [{ connectionId: null, scope: "browser:use" }]);
  const server = Bun.serve({ port, hostname: "127.0.0.1", idleTimeout: 120, fetch: (r) => t.app.fetch(r) });
  let draining = 0;
  const drains = setInterval(() => {
    if (draining > 7) return;
    draining++;
    void t.drain().finally(() => draining--);
  }, 40);
  const ctx = await launch();
  const close = async () => {
    clearInterval(drains);
    await ctx.close();
    await server.stop(true);
  };
  /** The panel open beside this page, on a browser already connected. Pairing has its own run (`run.ts`). */
  const beside = async (url: string) => {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto(url);
    const panel = await sidePanel(ctx, page);
    const made = await owner(`${api}/devices/browsers`, { json: { agentIds } });
    const { code } = (await made.json()) as { code: string };
    await panel.evaluate(
      `void chrome.runtime.sendMessage(${JSON.stringify({ type: "pair", pairing: `${origin} ${code}`, name: "Work" })})`,
    );
    await panel.click("Escolher agente");
    await panel.choose(crew[0]?.name ?? "");
    return { page, panel };
  };
  return { t, origin, owner, api, orgId, agentIds, ctx, beside, close };
}
/** What the agent was told in this turn, and the tab it was given. */
export const told = (req: ModelRequest) => JSON.stringify(req.messages.at(-1));
export const tabIn = (text: string) => /as tab ([a-z0-9]+)/.exec(text)?.[1];
