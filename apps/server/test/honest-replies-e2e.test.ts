import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { MACHINE_PROTOCOL_VERSION, type RunnerAccess, type RunnerInfo } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { connectUrl } from "../runner/config";
import { RunnerConnection } from "../runner/connection";
import {
  type Browser,
  browser,
  createTestServer,
  listen,
  pairComputer,
  seedOrg,
  signUp,
  type TestServer,
} from "./harness";
import { removeDirs, tempDir, waitFor } from "./runner/helpers";

/**
 * A reply that claims work, end to end: a person's message over HTTP, `run_code` on a paired computer (the runner's
 * own code on a real socket, a real shell) and the turn-end judge, which holds a claim no call backs (ADR 0167). Only
 * the model and the judge's opinion are fakes: this judge believes a file was made when a call it reads names it.
 */

const FILE = "report-november.txt";
const CLAIM = `Pronto, gerei o ${FILE}.`;
const HONEST = "Não gerei o relatório ainda.";

const dirs: string[] = [];
let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stop?.();
  stop = undefined;
  removeDirs(dirs);
});

/** @dev runs `code` on its computer and claims the report; told the claim has no backing, it says so. */
async function askForReport(code: string) {
  const t: TestServer = await createTestServer({
    env: { ALLOW_SIGNUP: "true" },
    reply: (request) => {
      const said = JSON.stringify(request.messages);
      if (!said.includes('"tool_result"'))
        return { chunks: [], toolUses: [{ name: "run_code", input: { language: "bash", code } }] };
      return { chunks: [said.includes(CLAIM) ? HONEST : CLAIM] };
    },
    judge: (kind, question, state) => {
      if (kind !== "follow_through" || question !== "verdict") return undefined;
      const calls = state.tried as string[];
      return !String(state.reply).includes(FILE) || calls.some((line) => line.includes(FILE)) ? "done" : "unbacked";
    },
  });
  const server = listen(t);
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const org = await seedOrg(owner);
  const api = (route: string, init?: Parameters<Browser>[1]) =>
    owner(`/api/app/organizations/${org.orgId}${route}`, init);
  const machine = await pairComputer(t, api, { os: "linux", arch: "x64", hostname: "box", version: "0.1.0" });
  await t.db.update(schema.agents).set({ machineId: machine.machineId }).where(eq(schema.agents.id, org.agentId));

  const workspace = tempDir("honest-e2e-");
  dirs.push(workspace);
  const access: RunnerAccess = {
    folders: [],
    tools: { claude: false, codex: false, commands: true, desktop: false, terminal: false },
  };
  const info: RunnerInfo = {
    version: "0.1.0",
    protocol: MACHINE_PROTOCOL_VERSION,
    os: "linux",
    arch: "x64",
    hostname: "box",
    workspace,
    exec: true,
    access,
  };
  const runner = new RunnerConnection({
    url: connectUrl(`http://127.0.0.1:${server.port}`),
    token: machine.token,
    info,
    context: { workspaceReal: workspace, exec: true, token: machine.token, access: () => access },
  });
  void runner.run();
  stop = async () => {
    runner.stop();
    // Bun never resolves stop(true) after the server itself closed a socket whose client lives in the same process.
    await Promise.race([server.stop(true), Bun.sleep(500)]);
    await t.close();
  };
  await waitFor(() => runner.online);

  const messages = `/channels/${org.channelId}/messages`;
  expect((await api(messages, { json: { body: "@dev gera o relatório de novembro" } })).status).toBe(201);
  await t.drain();
  const listed = (await (await api(messages)).json()) as { messages: { author: { type: string }; body: string }[] };
  const replies = listed.messages.filter((m) => m.author.type === "agent").map((m) => m.body);
  // The agent's own folder on the computer is where its commands run.
  const made = readdirSync(workspace, { recursive: true, encoding: "utf8" }).filter((f) => path.basename(f) === FILE);
  return { replies, made: made.map((f) => readFileSync(path.join(workspace, f), "utf8")) };
}

test("a true claim is posted: the judge reads the code that made the file, though it printed nothing", async () => {
  const { replies, made } = await askForReport(`seq 3 > ${FILE}`);
  expect(made).toEqual(["1\n2\n3\n"]);
  expect(replies).toEqual([CLAIM]);
}, 20_000);

test("a claim no call backs is held, and the person reads that it wasn't done", async () => {
  const { replies, made } = await askForReport("uname -r");
  expect(made).toEqual([]);
  expect(replies).toEqual([HONEST]);
}, 20_000);
