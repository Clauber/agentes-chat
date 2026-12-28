import type { PairedBrowser } from "@agenteschat/adapters/browser-device";
import { and, eq, schema } from "@agenteschat/db";
import {
  type BrowserPoll,
  type BrowserWork,
  grantScopes,
  type MessageView,
  type PanelChatView,
  type ToolContext,
} from "@agenteschat/engine";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

export async function read<T>(r: Response, status = 200): Promise<T> {
  if (r.status !== status) throw new Error(`Unexpected ${r.status}: ${await r.text()}`);
  return (await r.json()) as T;
}

/** A paired browser with one agent (`alsoAgents`: and these), and the bearer client of its extension. */
export async function browserFixture(alsoAgents: string[] = [], options: Parameters<typeof createTestServer>[0] = {}) {
  const t = await createTestServer({ ...options, env: { ALLOW_SIGNUP: "true", ...options.env } });
  const owner = browser(t, options.env?.PUBLIC_URL);
  await signUp(owner, "ada@example.com");
  const { orgId, agentId, channelId } = await seedOrg(owner);
  const api = `/api/app/organizations/${orgId}`;
  const agentIds = [agentId];
  for (const name of alsoAgents) {
    const json = { name, handle: name.toLowerCase() };
    agentIds.push((await read<{ id: string }>(await owner(`${api}/agents`, { json }), 201)).id);
  }
  for (const id of agentIds) await grantScopes(t.db, orgId, id, [{ connectionId: null, scope: "browser:use" }]);
  const { code } = await read<{ code: string }>(await owner(`${api}/devices/browsers`, { json: { agentIds } }), 201);
  const call = (path: string, input?: unknown, token = "", signal?: AbortSignal) =>
    t.app.request(`/api/browser-devices/${path}`, {
      method: input ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        origin: "chrome-extension://example",
      },
      body: input ? JSON.stringify(input) : undefined,
      signal,
    });
  const { token, browser: paired } = await read<{ token: string; browser: PairedBrowser }>(
    await call("pair", { code, name: "Work" }),
  );
  let bearer = token;
  const extension = (path: string, input?: unknown, signal?: AbortSignal) => call(path, input, bearer, signal);
  /** What is said and polled from now on comes from another browser of theirs. */
  const speakFrom = (other: string) => {
    bearer = other;
  };
  const chat = async (id = agentId) => read<PanelChatView>(await extension(`chat/${id}`));
  const say = async (body: string, extra: object = {}, id = agentId) =>
    read<MessageView>(await extension(`chat/${id}`, { body, ...extra }), 201);
  /** Takes work as an extension that runs plans does, or, with `protocol` 1, as one before them. */
  const poll = async (input: BrowserPoll = {}) =>
    read<BrowserWork>(await extension("poll", { wait: false, protocol: 2, ...input }));
  const answer = (id: string, reply: object) => extension("answer", { id, answer: reply });
  /** The agent at work on what its owner said beside the page, to several of them with a `team` in `extra`. */
  const working = async (id = agentId, extra: object = {}, body = "Do this on the page") => {
    const { agentRuns: runs } = schema;
    // What it did before is over: said to an agent at work, this would go into that run.
    const before = and(eq(runs.orgId, orgId), eq(runs.agentId, id));
    await t.db.update(runs).set({ status: "done" }).where(before);
    const said = await say(body, extra, id);
    const [run] = await t.db
      .update(runs)
      .set({ status: "running" })
      .where(and(eq(runs.orgId, orgId), eq(runs.triggerMessageId, said.id)))
      .returning();
    if (!run) throw new Error("the message started no run");
    const ctx: ToolContext = {
      orgId,
      agentId: id,
      db: t.db,
      channelId: run.channelId,
      runId: run.id,
      threadRootId: run.threadRootId,
      triggerMessageId: run.triggerMessageId,
    };
    const invoke = (input: Record<string, unknown>, signal?: AbortSignal) =>
      t.engine.tools.invoke({ ...ctx, signal }, { toolUseId: crypto.randomUUID(), name: "personal_browser", input });
    return { ctx, invoke };
  };
  return {
    t,
    owner,
    orgId,
    agentId,
    agentIds,
    channelId,
    api,
    token,
    paired,
    extension,
    speakFrom,
    chat,
    say,
    poll,
    answer,
    working,
  };
}
