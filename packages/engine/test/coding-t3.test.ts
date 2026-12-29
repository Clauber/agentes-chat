import { expect, test } from "bun:test";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { publicProject } from "../src/coding/projects";
import { CodingLaunchRejected, CodingRefused, type CodingSession } from "../src/coding/provider";
import { t3Provider } from "../src/coding/t3";
import { chosenT3Model, parseT3Model, t3Models } from "../src/coding/t3-models";
import { type McpCallResult, mcpSessionOver } from "../src/connectors/mcp";

const threadId = "mcp:launch:abc";
const url = `t3-thread://v2/env/${threadId}`;
const session: CodingSession = { id: threadId, url, state: "working", cursor: "first" };
const prUrl = "https://example.com/demo/web/pull/5";
const input = { projectId: "web", title: "Fix checkout", prompt: "Check the coupon", requestId: "req1" };
const turn = { threadId, projectId: "web", link: `[Fix checkout](${url})`, runId: "first", status: "starting" };
const ok = (structuredContent: unknown): McpCallResult => ({ structuredContent, isError: false, content: "summary" });
const read = (status: string, extra = {}, items: unknown[] = []) =>
  ok({ thread: { threadId, status, latestRunId: "first", ...extra }, items });
const refused = { isError: true, content: "sensitive server details" };

test("the model picker shows available supervised choices, favorites first, without private labels or options", async () => {
  const provider = { providerInstanceId: "codex", canRunChildTask: true, models: [{ id: "alpha" }] };
  const providers = [
    {
      ...provider,
      displayName: "Private account",
      models: [
        { id: "alpha" },
        { id: "beta" },
        { id: "gamma", label: "private", options: [{}], favorite: true },
        { id: "alpha" },
        { id: "bad\nname" },
        { id: "bad@name" },
      ],
    },
    { ...provider, providerInstanceId: "other", runtimeModes: ["approval-required"] },
    { ...provider, providerInstanceId: "unsupervised", runtimeModes: ["full-access"] },
    { ...provider, providerInstanceId: "offline", canRunChildTask: false },
    { ...provider, providerInstanceId: "wrong/provider" },
    { ...provider, providerInstanceId: "user@example.com" },
  ];
  expect(
    await t3Models(async (name, args) => {
      expect([name, args]).toEqual(["orchestrator_capabilities", {}]);
      return { isError: false, content: JSON.stringify({ providers }) };
    }),
  ).toEqual(["codex/gamma", "codex/alpha", "other/alpha", "codex/beta"]);
  await expect(t3Models(async () => refused)).rejects.toThrow("T3 Code could not list models");
});

test("only a specific model can resume a launch, with no options, prompts or permission overrides", async () => {
  for (const invalid of [
    "",
    "beta",
    "/beta",
    "codex/",
    "codex/../x",
    "codex/a\n",
    "codex/x --auto",
    'codex/x","runtimeMode":"full-access',
    `codex/${"x".repeat(200)}`,
  ])
    expect(parseT3Model(invalid)).toBeUndefined();
  const choices = ["codex/alpha", "other/alpha", "codex/beta"];
  const catalog = async (query?: string) => (query === "vendor/gamma:1" ? ["other/vendor/gamma:1"] : choices);
  expect(await chosenT3Model("alpha", choices, catalog)).toBeUndefined();
  expect(await chosenT3Model("beta", choices, catalog)).toEqual({ instanceId: "codex", model: "beta" });
  expect(await chosenT3Model("other/vendor/gamma:1", choices, catalog)).toEqual({
    instanceId: "other",
    model: "vendor/gamma:1",
  });
  expect(await chosenT3Model("codex/alpha", choices, async () => ["other/alpha"])).toBeUndefined();
  expect(await chosenT3Model("codex/alpha", choices)).toBeUndefined();
  expect(await chosenT3Model("codex/alpha", null)).toEqual({ instanceId: "codex", model: "alpha" });
});

function fixture(...replies: McpCallResult[]) {
  const calls: [string, Record<string, unknown>][] = [];
  const provider = t3Provider(async (name, args) => {
    calls.push([name, args]);
    const result = replies.shift();
    if (!result) throw new Error(`Unexpected call to ${name}`);
    return result;
  });
  return { provider, calls };
}

test("the SDK transport preserves T3's structured result when its visible text only summarizes the call", async () => {
  const server = new McpServer({ name: "coding", version: "1" });
  server.registerTool("t3_project_list", { inputSchema: { cursor: z.number(), limit: z.number() } }, async () => ({
    content: [{ type: "text" as const, text: "One project" }],
    structuredContent: { projects: [{ id: "web", title: "Store" }], nextCursor: null },
  }));
  const [client, transport] = InMemoryTransport.createLinkedPair();
  await server.connect(transport);
  const connection = await mcpSessionOver(client);
  try {
    expect(await t3Provider(connection.callTool).projects()).toEqual([{ id: "web", name: "Store" }]);
  } finally {
    await connection.close();
  }
});

test("T3 deduplicates shifting pages, removes newly archived projects and keeps only useful match data", async () => {
  const web = { id: "web", title: "Web", workspaceRoot: "/private/folder", scripts: [{ command: "secret" }] };
  const { provider, calls } = fixture(
    { isError: false, content: JSON.stringify({ projects: [web, { id: "one", title: "One" }], nextCursor: 2 }) },
    ok({
      projects: [
        web,
        { id: "one", title: "One", archivedAt: "2026-01-01" },
        { id: "two", title: "Two", deletedAt: "2026-01-01" },
        { id: "mobile", title: "Mobile" },
      ],
      nextCursor: null,
    }),
  );
  expect(await provider.projects()).toEqual([
    { id: "web", name: "Web", path: "/private/folder" },
    { id: "mobile", name: "Mobile" },
  ]);
  expect(calls).toEqual([
    ["t3_project_list", { cursor: 0, limit: 100 }],
    ["t3_project_list", { cursor: 2, limit: 100 }],
  ]);
});

test("T3 matches a fork to its origin even when its primary identity describes upstream", async () => {
  const { provider } = fixture(
    ok({
      projects: [
        {
          id: "fork",
          title: "Shop",
          repositoryIdentity: {
            canonicalKey: "github.com/example/store",
            locator: { remoteName: "upstream", remoteUrl: "https://user:private@example.com/example/store.git" },
            origin: { canonicalKey: "github.com/example/fork" },
          },
        },
        {
          id: "checkout",
          title: "Shop",
          repositoryIdentity: {
            canonicalKey: "github.com/example/store",
            locator: { remoteName: "origin", remoteUrl: "git@github.com:example/checkout.git" },
          },
        },
        { id: "store", title: "Shop", repositoryIdentity: { canonicalKey: "github.com/example/store" } },
        { id: "docs", title: "Docs", repositoryIdentity: { webUrl: "https://github.com/example/docs" } },
        {
          id: "worker",
          title: "Worker",
          repositoryIdentity: { origin: { remoteUrl: "https://github.com/example/worker.git" } },
        },
        {
          id: "unverified",
          title: "Unverified",
          repositoryIdentity: {
            canonicalKey: "github.com/example/store",
            locator: { remoteName: "upstream", remoteUrl: "git@github.com:example/store.git" },
          },
        },
        { id: "local", title: "Local", repositoryIdentity: null },
      ],
    }),
  );
  expect(await provider.projects()).toEqual([
    { id: "fork", name: "Shop", repository: "github.com/example/fork", remoteName: "origin" },
    { id: "checkout", name: "Shop", repository: "github.com/example/checkout", remoteName: "origin" },
    { id: "store", name: "Shop", repository: "github.com/example/store", remoteName: "origin" },
    { id: "docs", name: "Docs", repository: "github.com/example/docs", remoteName: "origin" },
    { id: "worker", name: "Worker", repository: "github.com/example/worker", remoteName: "origin" },
    { id: "unverified", name: "Unverified", remoteName: "upstream" },
    { id: "local", name: "Local" },
  ]);
});

test("a stalled, backwards or truncated project scan never selects from a partial list", async () => {
  const projects = [{ id: "web", title: "Only so far" }];
  for (const nextCursor of [0, 1]) {
    const { provider } = fixture(ok({ projects, nextCursor: 1 }), ok({ projects, nextCursor }));
    await expect(provider.projects()).rejects.toThrow("Incomplete T3 Code project list");
  }
  const { provider, calls } = fixture(...Array.from({ length: 20 }, (_, i) => ok({ projects, nextCursor: i + 1 })));
  await expect(provider.projects()).rejects.toThrow("Incomplete T3 Code project list");
  expect(calls).toHaveLength(20);
});

test("never expose an unsafe T3 project identifier or silently skip it", async () => {
  for (const id of [
    "/private/store",
    "C:\\private\\store",
    "https://key@example.com",
    "sk-1234567890abcdef",
    "x\u202ey",
  ]) {
    const { provider } = fixture(
      ok({
        projects: [
          { id: "a", title: "A" },
          { id, title: "B" },
        ],
      }),
    );
    await expect(provider.projects()).rejects.toThrow(/^Invalid T3 Code project identifier$/);
  }
});

test("the MCP launch contract requires a worktree base, including for projects without a remote", async () => {
  const server = new McpServer({ name: "coding", version: "1" });
  const strategies: unknown[] = [];
  server.registerTool(
    "t3_thread_launch",
    {
      inputSchema: {
        workspaceStrategy: z.object({
          type: z.literal("worktree"),
          baseRef: z.string().min(1),
          startFromOrigin: z.boolean(),
        }),
      },
    },
    async ({ workspaceStrategy }) => {
      strategies.push(workspaceStrategy);
      return { content: [{ type: "text", text: "Started" }], structuredContent: turn };
    },
  );
  const [client, transport] = InMemoryTransport.createLinkedPair();
  await server.connect(transport);
  const connection = await mcpSessionOver(client);
  try {
    for (const [i, repositoryIdentity] of [
      { locator: { remoteName: "origin", remoteUrl: "git@github.com:example/store.git" } },
      { locator: { remoteName: "upstream" }, origin: { canonicalKey: "github.com/example/fork" } },
      { locator: { remoteName: "company" } },
      null,
    ].entries()) {
      const provider = t3Provider((name, args) =>
        name === "t3_project_list"
          ? Promise.resolve(ok({ projects: [{ id: "web", title: "Store", repositoryIdentity }] }))
          : connection.callTool(name, args),
      );
      const [project] = await provider.projects();
      if (!project) throw new Error("Missing project");
      expect(await provider.start({ ...input, project, requestId: `launch-${i}` })).toEqual(session);
    }
    expect(strategies).toEqual([
      { type: "worktree", baseRef: "origin/HEAD", startFromOrigin: true },
      { type: "worktree", baseRef: "origin/HEAD", startFromOrigin: true },
      { type: "worktree", baseRef: "company/HEAD", startFromOrigin: true },
      { type: "worktree", baseRef: "HEAD", startFromOrigin: false },
    ]);
  } finally {
    await connection.close();
  }
});

test("checkout metadata stays private and an unsafe remote never becomes a Git ref", async () => {
  for (const remoteName of ["company", "--help", "../branch", "x\u202ey", "https://key@example.com"]) {
    const repositoryIdentity = { locator: { remoteName } };
    const { provider, calls } = fixture(ok({ projects: [{ id: "web", title: "Shop", repositoryIdentity }] }), ok(turn));
    const [project] = await provider.projects();
    if (!project) throw new Error("Missing project");
    expect(publicProject(project)).toEqual({ id: "web", name: "Shop" });
    await provider.start({ ...input, project });
    expect(calls[1]?.[1].workspaceStrategy).toMatchObject({
      baseRef: remoteName === "company" ? "company/HEAD" : "HEAD",
    });
  }
});

test("T3 launch validation failures disclose only a known reason across MCP error formats", async () => {
  const project = "/private/checkout";
  const { provider } = fixture({
    ...refused,
    structuredContent: { code: "invalid_request", message: `Base ref does not resolve in ${project}` },
  });
  const invalid = t3Provider(async () => {
    throw Object.assign(new Error(`Invalid runtimeMode in ${project}`), { code: -32602 });
  });
  for (const [app, reason] of [
    [provider, "worktree"],
    [invalid, "parameters"],
  ] as const) {
    const error = await app.start(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CodingLaunchRejected);
    expect(error).toMatchObject({ reason });
    expect(String(error)).not.toContain(project);
  }
});

test("an outside launch can use the environment default or receive a text-only MCP refusal", async () => {
  const server = new McpServer({ name: "coding", version: "1" });
  const launches: string[] = [];
  server.registerTool(
    "t3_thread_launch",
    { inputSchema: { clientRequestId: z.string(), modelSelection: z.unknown().optional() } },
    async ({ clientRequestId, modelSelection }) => {
      expect(modelSelection).toBeUndefined();
      launches.push(clientRequestId);
      if (clientRequestId === "configured") return { content: [], structuredContent: turn };
      const failure = {
        _tag: "OrchestratorMcpFailure",
        code: "invalid_request",
        message:
          "Pass modelSelection: the project has no default model. orchestrator_capabilities lists providers and models.",
      };
      return { isError: true, content: [{ type: "text", text: JSON.stringify(failure) }] };
    },
  );
  const [client, transport] = InMemoryTransport.createLinkedPair();
  await server.connect(transport);
  const connection = await mcpSessionOver(client);
  try {
    const provider = t3Provider(connection.callTool);
    await expect(provider.start(input)).rejects.toMatchObject({ reason: "missingModel" });
    expect(launches).toEqual([input.requestId]);
    expect(await provider.start({ ...input, requestId: "configured" })).toEqual(session);
  } finally {
    await connection.close();
  }
});

test("an unknown failure mentioning the default model never confirms launch was refused", async () => {
  const message = "Pass modelSelection: the project has no default model. /private/checkout";
  for (const content of [message, JSON.stringify({ code: "orchestration_error", message }), "{invalid JSON"]) {
    const { provider, calls } = fixture({ isError: true, content });
    await expect(provider.start(input)).rejects.toThrow(/^T3 Code refused t3_thread_launch$/);
    expect(calls).toHaveLength(1);
  }
});

test("launch a supervised worktree, retry with the same key, and steer the same thread", async () => {
  const { provider, calls } = fixture(ok(turn), ok(turn), ok({ threadId, runId: "second", delivery: "started" }));
  const opened = await provider.start(input);
  expect(opened).toEqual(session);
  expect(await provider.start(input)).toEqual(opened);
  expect(calls[0]).toEqual([
    "t3_thread_launch",
    {
      projectId: "web",
      title: input.title,
      message: input.prompt,
      clientRequestId: "req1",
      runtimeMode: "approval-required",
      workspaceStrategy: { type: "worktree", baseRef: "HEAD", startFromOrigin: false },
    },
  ]);
  expect(calls[1]).toEqual(calls[0]);
  const next = await provider.send({ ...opened, state: "completed", text: "Done" }, "Check iOS too", "req2");
  expect(next).toMatchObject({ id: threadId, cursor: "second", state: "working", url });
  expect(next.text).toBeUndefined();
  expect(calls[2]).toEqual([
    "t3_thread_send",
    { threadId, message: "Check iOS too", mode: "auto", clientRequestId: "req2" },
  ]);
});

test("show only the latest assistant message of this turn and the linked pull request", async () => {
  const item = { type: "assistant_message", sourceThreadId: threadId, runId: "first", visibility: "local" };
  const { provider, calls } = fixture(
    read("running", { activeRunId: "second", latestRunId: "second" }, [{ ...item, position: 2, text: "stale" }]),
    read("completed", { linkedPullRequest: { url: prUrl } }, [
      { ...item, position: 1, text: "Working" },
      { ...item, position: 4, text: "Done" },
      { ...item, position: 5, text: "old", runId: "previous" },
      { ...item, position: 6, text: "copied", visibility: "inherited" },
      { ...item, position: 7, text: "other", sourceThreadId: "someone-else" },
      { ...item, position: 8, text: "child", subagentId: "helper" },
      { ...item, position: 9, text: "prompt", type: "user_message" },
    ]),
  );
  expect((await provider.read(session)).text).toBeUndefined();
  expect(await provider.read(session)).toEqual({ ...session, state: "completed", text: "Done", prUrl });
  expect(calls[0]?.[1]).toMatchObject({ threadId, view: "messages" });
});

test("an explicit answer addresses only the question shown, using the option's provider value", async () => {
  const question = ok({
    requestId: "pending",
    questions: [
      { id: "target", question: "Where?", options: [{ label: "Phone", value: "mobile" }], allowCustomAnswer: false },
    ],
  });
  const { provider, calls } = fixture(
    read("waiting", { pendingRequestCount: 1 }),
    ok({ requestIds: ["pending"] }),
    question,
    question,
    question,
    ok({ sequence: 4 }),
  );
  const asked = await provider.read(session);
  expect(asked).toMatchObject({ state: "waiting", text: "Where?\n• Phone" });
  await expect(provider.send(asked, "Unknown", "other")).rejects.toThrow("Choose one");
  const answer = await provider.send(asked, "Phone", "answer");
  expect(answer.state).toBe("working");
  expect(answer.text).toBeUndefined();
  expect(calls[1]).toEqual(["t3_pending_request", { action: "list", threadId }]);
  expect(calls.at(-1)).toEqual([
    "t3_pending_request",
    {
      action: "respond",
      threadId,
      requestId: "pending",
      answers: { target: "mobile" },
    },
  ]);
});

test("a stale reply can never answer a replacement question or become a fresh turn", async () => {
  const { provider, calls } = fixture(
    read("running", { pendingQuestionRequestIds: ["first-question"] }),
    ok({ requestId: "first-question", questions: [{ id: "name", question: "Name?" }] }),
    ok({ requestId: "other-question", questions: [{ id: "name", question: "Name?" }] }),
  );
  const asked = await provider.read(session);
  expect(asked).toMatchObject({ state: "waiting", text: "Name?" });
  await expect(provider.send(asked, "Demo", "reply")).rejects.toThrow("changed");
  expect(calls.slice(1).map(([, args]) => args.action)).toEqual(["read", "read"]);
});

test("with no pull request linked in T3, only one of the project's own repository is the session's", async () => {
  const own = "https://github.com/example/store/pull/42";
  const other = "https://github.com/another/library/pull/7";
  const answer = (text: string) =>
    read("completed", { projectId: "web" }, [{ type: "assistant_message", runId: "first", position: 2, text }]);
  const project = (repositoryIdentity: unknown, extra = {}) =>
    ok({ projects: [{ id: "web", title: "Store", repositoryIdentity, ...extra }], nextCursor: null });
  const store = project({ canonicalKey: "github.com/example/store" });
  const upstream = {
    canonicalKey: "github.com/example/store",
    origin: { remoteUrl: "git@github.com:me/store.git" },
  };
  const found = async (known: string | undefined, ...replies: McpCallResult[]) =>
    (await fixture(...replies).provider.read({ ...session, prUrl: known })).prUrl;

  // What it read to compare comes first in its answer, and its own work after.
  expect(await found(undefined, answer(`Like ${other}, this is [ready](${own}).`), store)).toBe(own);
  expect(await found(undefined, answer(`Theirs does the same: ${other}`), store)).toBeUndefined();
  expect(await found(undefined, answer(`Opened ${own}`), project(upstream))).toBe(own);
  expect(await found(undefined, answer(`Opened ${own}`), project(upstream, { archivedAt: "2026-01-01" }))).toBe(own);
  // One taken by mistake before goes away with the next reading, and a good one stays.
  expect(await found(other, answer("Done"), store)).toBeUndefined();
  expect(await found(own, answer("Done"), store)).toBe(own);

  // Whose it is can't be told: nothing new is taken for the session's work, and nothing known is lost.
  for (const unknown of [refused, project(null), ok({ projects: [], nextCursor: null })]) {
    expect(await found(undefined, answer(`Opened ${own}`), unknown)).toBeUndefined();
    expect(await found(own, answer("Done"), unknown)).toBe(own);
  }
  // On a host whose links we don't read in a text, it came from T3.
  expect(await found(prUrl, answer("Done"))).toBe(prUrl);
});

test("keep approvals and unavailable or multi-question forms in T3, and don't ask for background work", async () => {
  const { provider, calls } = fixture(
    read("waiting", { blockedOnThreadWait: true }),
    read("waiting", { pendingRequestCount: 1 }),
    ok({ requestIds: [] }),
    read("waiting", { pendingRequestCount: 1 }),
    refused,
    read("waiting", { pendingQuestionRequestIds: ["a", "b"] }),
    read("waiting", { pendingQuestionRequestIds: ["one"] }),
    ok({ requestId: "one", questions: [{ id: "q", question: "Where?", allowCustomAnswer: false }] }),
  );
  expect((await provider.read(session)).state).toBe("working");
  for (let i = 0; i < 4; i++) {
    const asked = await provider.read(session);
    expect(asked.state).toBe("waiting");
    expect(asked.text).toBeUndefined();
    await expect(provider.send(asked, "Yes", "reply")).rejects.toThrow("in T3 Code");
  }
  expect(calls.length).toBe(8);
});

test("stop requests an interrupt and confirms the outcome even if the final answer won the race", async () => {
  const { provider, calls } = fixture(
    ok({ threadId, status: "interrupt_requested" }),
    read("interrupted"),
    ok({ threadId, status: "no_active_run" }),
    read("completed", { pullRequests: [{ url: prUrl }] }),
  );
  expect((await provider.stop(session)).state).toBe("stopped");
  expect(calls[0]).toEqual(["t3_thread_interrupt", { threadId, stop: true }]);
  expect(await provider.stop(session)).toMatchObject({ state: "completed", prUrl });
});

test("a thread raised above our access says so for a message, an answer and a stop, without T3's own text", async () => {
  const failure = {
    _tag: "OrchestratorMcpFailure",
    code: "runtime_mode_escalation_denied",
    message: `Thread "${threadId}" runs in full-access/default, above this caller's approval-required/default limit.`,
  };
  const raised = { isError: true, content: JSON.stringify(failure) };
  const { provider } = fixture(
    raised,
    raised,
    ok({ requestId: "asked", questions: [{ id: "name", question: "Name?" }] }),
    raised,
  );
  const asked: CodingSession = { ...session, state: "waiting", cursor: JSON.stringify(["asked", "name"]) };
  for (const attempt of [
    () => provider.send(session, "Go on", "req2"),
    () => provider.stop(session),
    () => provider.send(asked, "Demo", "req3"),
  ]) {
    const error = await attempt().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CodingRefused);
    expect(String(error)).not.toContain(threadId);
  }
});

test("reject malformed and cross-thread responses, hide refusal details and discard unsafe links", async () => {
  const { provider } = fixture(
    refused,
    { isError: false, content: "sensitive invalid output" },
    ok({ ...turn, projectId: "other" }),
    read("completed", { threadId: "other" }),
    read("failed", { link: "[bad](javascript:alert)", linkedPullRequest: { url: "https://key@example.com/" } }),
    ok({ ...turn, link: "https://example.com/threads/env/mcp%3Alaunch%3Aabc" }),
  );
  await expect(provider.start(input)).rejects.toThrow(/^T3 Code refused t3_thread_launch$/);
  await expect(provider.projects()).rejects.toThrow(/^Invalid T3 Code response to t3_project_list$/);
  await expect(provider.start(input)).rejects.toThrow("Unexpected T3 Code project");
  await expect(provider.read(session)).rejects.toThrow("Unexpected T3 Code thread");
  const failed = await provider.read({ ...session, url: undefined });
  expect(failed.state).toBe("failed");
  expect(failed.url).toBeUndefined();
  expect(failed.prUrl).toBeUndefined();
  expect((await provider.start(input)).url).toBe("https://example.com/threads/env/mcp%3Alaunch%3Aabc");
});

test("only a branch name from the T3 thread is retained, including when the worker asks for help", async () => {
  const { provider } = fixture(
    read("waiting", { branch: "fix/checkout", worktreePath: "/private/worktree", pendingQuestionRequestIds: [] }),
    read("running", { branch: "/private/worktree" }),
    read("running", { branch: "HEAD" }),
    read("running", { branch: "fix/checkout\nsecret" }),
  );
  const task = await provider.read(session);
  expect(task.branch).toBe("fix/checkout");
  expect(JSON.stringify(task)).not.toContain("/private");
  for (let i = 0; i < 3; i++) expect((await provider.read(session)).branch).toBeUndefined();
});

test("a launch runs in the agent's mode, asking when none is given", async () => {
  for (const [mode, runtimeMode] of [
    [undefined, "approval-required"],
    ["ask", "approval-required"],
    ["edits", "auto-accept-edits"],
    ["auto", "auto"],
    ["full", "full-access"],
  ] as const) {
    const { provider, calls } = fixture(ok(turn));
    await provider.start({ ...input, ...(mode && { mode }) });
    expect(calls[0]?.[1].runtimeMode).toBe(runtimeMode);
  }
});

const escalation = {
  isError: true,
  content: JSON.stringify({
    code: "runtime_mode_escalation_denied",
    message: "Child runtime mode auto is broader than parent mode approval-required.",
  }),
};
const unsupported = {
  isError: true,
  content: JSON.stringify({
    code: "invalid_request",
    message: "Provider pi does not offer runtime mode auto, so it would run as approval-required.",
  }),
};

test("Auto refused by the provider or the connection's access steps down, never to T3's own default", async () => {
  const steps = ["auto", "auto-accept-edits", "approval-required"];
  for (const refusal of [unsupported, escalation]) {
    for (const refusals of [1, 2]) {
      const { provider, calls } = fixture(...Array(refusals).fill(refusal), ok(turn));
      expect(await provider.start({ ...input, mode: "auto" })).toEqual(session);
      expect(calls.map(([, args]) => args.runtimeMode)).toEqual(steps.slice(0, refusals + 1));
      // The same request each time, key included: only the mode changes.
      for (const call of calls)
        expect(call).toEqual(["t3_thread_launch", { ...calls[0]?.[1], runtimeMode: call[1].runtimeMode }]);
    }
    const { provider, calls } = fixture(refusal, refusal, refusal);
    await expect(provider.start({ ...input, mode: "auto" })).rejects.toMatchObject({ reason: "mode" });
    expect(calls.map(([, args]) => args.runtimeMode)).toEqual(steps);
  }
  // Another failure on the way down may have started the thread, so it stops there.
  const { provider, calls } = fixture(unsupported, refused);
  await expect(provider.start({ ...input, mode: "auto" })).rejects.toThrow(/^T3 Code refused t3_thread_launch$/);
  expect(calls).toHaveLength(2);
});

test("Full access refused by the provider or the connection's access goes once more in T3's default", async () => {
  for (const refusal of [unsupported, escalation]) {
    const { provider, calls } = fixture(refusal, ok(turn));
    expect(await provider.start({ ...input, mode: "full" })).toEqual(session);
    const { runtimeMode, ...rest } = calls[0]?.[1] ?? {};
    expect(runtimeMode).toBe("full-access");
    // The same request, key included, with no mode of ours.
    expect(calls[1]).toEqual(["t3_thread_launch", rest]);

    const again = fixture(refusal, refusal);
    await expect(again.provider.start({ ...input, mode: "full" })).rejects.toMatchObject({ reason: "mode" });
    expect(again.calls).toHaveLength(2);
  }
});

test("a stricter mode is never launched again in another, nor is a launch that failed for another reason", async () => {
  for (const mode of ["ask", "edits", undefined] as const)
    for (const refusal of [unsupported, escalation]) {
      const { provider, calls } = fixture(refusal);
      await expect(provider.start({ ...input, ...(mode && { mode }) })).rejects.toMatchObject({ reason: "mode" });
      expect(calls).toHaveLength(1);
    }
  // A lost or unknown answer may have started the thread.
  const { provider, calls } = fixture(refused);
  await expect(provider.start({ ...input, mode: "auto" })).rejects.toThrow(/^T3 Code refused t3_thread_launch$/);
  expect(calls).toHaveLength(1);
});

test("the model picker hides providers by mode only for Supervised and Auto-accept edits", async () => {
  const provider = { canRunChildTask: true, models: [{ id: "alpha" }] };
  const providers = [
    { ...provider, providerInstanceId: "any" },
    { ...provider, providerInstanceId: "supervised", runtimeModes: ["approval-required"] },
    {
      ...provider,
      providerInstanceId: "open",
      runtimeModes: ["approval-required", "auto-accept-edits", "full-access"],
    },
  ];
  const call = async () => ({ isError: false, content: JSON.stringify({ providers }) });
  expect(await t3Models(call)).toEqual(["any/alpha", "supervised/alpha", "open/alpha"]);
  expect(await t3Models(call, undefined, "edits")).toEqual(["any/alpha", "open/alpha"]);
  // A provider without these two starts in another mode.
  expect(await t3Models(call, undefined, "auto")).toEqual(["any/alpha", "supervised/alpha", "open/alpha"]);
  expect(await t3Models(call, undefined, "full")).toEqual(["any/alpha", "supervised/alpha", "open/alpha"]);
});
