import { expect, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { MACHINE_PROTOCOL_VERSION, type RunnerAccess } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { CodexAppServers } from "../runner/brain-codex-app";
import { connectUrl } from "../runner/config";
import { RunnerConnection } from "../runner/connection";
import { type Browser, browser, createTestServer, listen, pairComputer, seedOrg, signUp } from "./harness";
import { removeDirs, tempDir, waitFor } from "./runner/helpers";

// Only the CLI is scripted. The app posts to the channel, the worker sends the turn over the socket,
// and the paired runner has to stop the first process before the reply can come from the second.
test.skipIf(process.platform === "win32")(
  "a silent Codex start gives the channel one answer on a fresh default thread",
  async () => {
    const t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
    const server = listen(t);
    const workspace = tempDir("codex-start-");
    let runner: RunnerConnection | undefined;
    const home = process.env.CODEX_HOME;
    process.env.CODEX_HOME = path.join(workspace, "codex-home");
    const model = "gpt-6.1-sol";
    const log = path.join(workspace, "rpc.jsonl");
    const runs = new Map();
    let previous: ChildProcess | undefined;
    let overlap = false;
    const app = new CodexAppServers({
      runs,
      firstActivityMs: 1_000,
      spawn: (_, args, options) => {
        if (previous && previous.exitCode === null && previous.signalCode === null) overlap = true;
        previous = spawn(process.execPath, [path.join(import.meta.dir, "runner/fake-codex-app.mjs"), ...args], {
          ...options,
          env: {
            ...options.env,
            FAKE_CODEX_LOG: log,
            FAKE_SILENT_MODEL: model,
          },
        });
        return previous;
      },
    });
    try {
      const owner = browser(t);
      await signUp(owner, "owner@example.com");
      const org = await seedOrg(owner);
      const api = (route: string, init?: Parameters<Browser>[1]) =>
        owner(`/api/app/organizations/${org.orgId}${route}`, init);
      const computer = { os: "linux" as const, arch: "x64", hostname: "box", version: "0.1.0" };
      const machine = await pairComputer(t, api, computer);

      await t.db
        .update(schema.agents)
        .set({ machineId: machine.machineId, brain: "codex", brainModel: model })
        .where(eq(schema.agents.id, org.agentId));
      const access: RunnerAccess = {
        folders: [],
        tools: { claude: false, codex: true, commands: true, desktop: false, terminal: false },
      };
      const version = "codex-cli 0.166.0";

      runner = new RunnerConnection({
        url: connectUrl(`http://127.0.0.1:${server.port}`),
        token: machine.token,
        info: {
          ...computer,
          protocol: MACHINE_PROTOCOL_VERSION,
          workspace,
          exec: true,
          access,
          executors: { codex: { version } },
        },
        context: {
          workspaceReal: workspace,
          exec: true,
          token: machine.token,
          access: () => access,
          codex: {
            runnerHome: workspace,
            runs,
            app,
            codexVersion: () => version,
            spawn: () => {
              throw new Error("Unexpected exec fallback");
            },
          },
        },
      });
      void runner.run();
      await waitFor(() => !!runner?.online);
      const messages = `/channels/${org.channelId}/messages`;
      expect((await api(messages, { json: { body: "@dev oi" } })).status).toBe(201);
      await t.drain();
      const listed = (await (await api(messages)).json()) as { messages: { author: { type: string }; body: string }[] };
      expect(overlap).toBe(false);
      const calls = readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(calls.filter((c) => c.rpc === "turn/start").map((c) => c.params.model)).toEqual([model, undefined]);
      expect(calls.filter((c) => c.rpc === "thread/start" || c.rpc === "thread/resume").map((c) => c.rpc)).toEqual([
        "thread/start",
        "thread/start",
      ]);
      expect(listed.messages.filter((m) => m.author.type === "agent").map((m) => m.body)).toEqual(["pong"]);
    } finally {
      runner?.stop();
      app.close();
      if (home === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = home;
      await Promise.race([server.stop(true), Bun.sleep(500)]);
      await t.close();
      removeDirs([workspace]);
    }
  },
  20_000,
);
