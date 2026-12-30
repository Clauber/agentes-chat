import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLI_HOME_ONLY } from "@agenteschat/adapters/machine-protocol";
import { agentsCopy, agentsProgram, agentsReach, agentsStart, type RunAs } from "../../runner/agent-reach";
import { AGENT_USERS_FILE, PROBE_AGENT_UID } from "../../runner/agent-users";
import {
  cachedExecutors,
  codexCandidates,
  EXECUTORS_RETRY_MS,
  type RunResult,
  setCliPick,
} from "../../runner/executors";
import { AGENT_CLIS } from "../../runner/service";
import { removeDirs, tempDir } from "./helpers";

/*
 * System mode: a coding CLI counts as the computer's only when its agents' users can start it, each as itself with
 * its own PATH. A computer here is a list of programs, each with who may run it; a run looks the command up on the
 * PATH it was given, as the user `setpriv` names, the way the real launcher's `execvp` does.
 */

const dirs: string[] = [];
afterEach(() => removeDirs(dirs));

const ANA = { id: "0193aaaa-0000-7000-8000-000000000001", user: "ag-0193aaaa", uid: 21000 };
const BIA = { id: "0193bbbb-0000-7000-8000-000000000002", user: "ag-0193bbbb", uid: 21001 };

function runnerHome(users: (typeof ANA)[]) {
  const home = tempDir("reach-");
  dirs.push(home);
  writeFileSync(path.join(home, AGENT_USERS_FILE), JSON.stringify(users));
  return home;
}

/** `files`: a program's full path and who may run it (`all`, or only these users; root always). `newer`: at 1.3.0. */
function computer(files: Record<string, "all" | string[]>, newer: string[] = []) {
  const asked: { user: string; path: string }[] = [];
  const run: RunAs = async (argv, env) => {
    const reuid = argv.find((a) => a.startsWith("--reuid="))?.slice("--reuid=".length) ?? "root";
    const user = reuid === String(PROBE_AGENT_UID) ? "stand-in" : reuid;
    const at = argv.indexOf("--version");
    const command = argv[at - 1] ?? "";
    asked.push({ user, path: env.PATH ?? "" });
    for (const dir of (env.PATH ?? "").split(":")) {
      const file = path.join(dir, command);
      const who = files[file];
      if (who === "all" || who?.includes(user))
        return { status: 0, stdout: `${command} ${newer.includes(file) ? "1.3.0" : "1.2.3"}\n` };
    }
    // setpriv's own exit when execvp finds nothing it may run.
    return { status: 127, stdout: "", stderr: `setpriv: failed to execute ${command}: No such file or directory` };
  };
  return { run, asked };
}

const found = {
  claude: { version: "2.1.325 (Claude Code)" },
  codex: { version: "codex-cli 0.190.0" },
};

test("a CLI only root can start isn't the agents': it leaves the list and says so", async () => {
  // Codex in root's own ~/.local/bin (root's look found it there); Claude Code where every agent's PATH has it.
  const home = runnerHome([ANA]);
  const { run } = computer({ "/root/.local/bin/codex": [], "/usr/local/bin/claude": "all" });
  expect((await agentsReach(found, home, run)).found).toEqual({
    claude: { version: "claude 1.2.3" },
    broken: { codex: CLI_HOME_ONLY },
  });
});

/** An agent's PATH ends with its plugins' launchers, then their programs, in its own home. */
const plugins = (path: string, home: string) =>
  `${path}:${home}/.local/share/agentes-plugins/run:${home}/.local/share/agentes-plugins/bin`;

test("each agent is asked as its own user with its own PATH, only when the shared PATH doesn't have it", async () => {
  // Ana installed Codex in her own ~/.local/bin; Bia has none.
  const home = runnerHome([ANA, BIA]);
  const { run, asked } = computer({ "/home/ag-0193aaaa/.local/bin/codex": ["ag-0193aaaa"] });
  expect((await agentsReach({ codex: found.codex }, home, run)).found).toEqual({ broken: { codex: CLI_HOME_ONLY } });
  expect(asked).toEqual([
    { user: "stand-in", path: `${AGENT_CLIS}:/usr/local/bin:/usr/bin:/bin` },
    {
      user: "ag-0193aaaa",
      path: plugins(`${AGENT_CLIS}:/usr/local/bin:/usr/bin:/bin:/home/ag-0193aaaa/.local/bin`, "/home/ag-0193aaaa"),
    },
    {
      user: "ag-0193bbbb",
      path: plugins(`${AGENT_CLIS}:/usr/local/bin:/usr/bin:/bin:/home/ag-0193bbbb/.local/bin`, "/home/ag-0193bbbb"),
    },
  ]);
  // Both have it: it is the computer's.
  const both = computer({
    "/home/ag-0193aaaa/.local/bin/codex": ["ag-0193aaaa"],
    "/home/ag-0193bbbb/.local/bin/codex": ["ag-0193bbbb"],
  });
  expect((await agentsReach({ codex: found.codex }, home, both.run)).found).toEqual({
    codex: { version: "codex 1.2.3" },
  });
  // On every agent's PATH: one look, as the stand-in.
  const shared = computer({ "/usr/local/bin/codex": "all" });
  expect((await agentsReach({ codex: found.codex }, home, shared.run)).found).toEqual({
    codex: { version: "codex 1.2.3" },
  });
  expect(shared.asked).toHaveLength(1);
});

test("the program behind a command is the one on every agent's PATH, never one in an agent's own folder", () => {
  const dir = tempDir("reach-bin-");
  dirs.push(dir);
  const [shared, copies] = [path.join(dir, "bin"), path.join(dir, "copies")];
  for (const d of [shared, copies]) mkdirSync(d);
  expect(agentsProgram("some-cli", [shared])).toBeNull();
  writeFileSync(path.join(copies, "some-cli"), "#!/bin/sh\n", { mode: 0o755 });
  symlinkSync(path.join(copies, "some-cli"), path.join(shared, "some-cli"));
  expect(agentsProgram("some-cli", [shared])).toBe(realpathSync(path.join(copies, "some-cli")));
});

test("a check that can't tell keeps the agents' last version, never root's newer one, and is asked again soon", async () => {
  const home = runnerHome([ANA]);
  const asked: string[] = [];
  const slow: RunAs = async (argv) => {
    asked.push(argv.at(-2) ?? "");
    return { status: null, stdout: "", error: Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }) };
  };
  // Root runs copies of its own, which are on no agent's PATH.
  for (const command of ["claude", "codex"]) {
    writeFileSync(path.join(home, command), "#!/bin/sh\n", { mode: 0o755 });
    setCliPick(command, path.join(home, command));
  }
  try {
    const look = (prev = {}, now = found) => agentsReach({ ...now, broken: { grok: "segfault" } }, home, slow, prev);
    const last = { claude: { version: "2.1.300 (Claude Code)" }, codex: { version: "codex-cli 0.170.0" } };
    expect(await look(last)).toEqual({ found: { ...last, broken: { grok: "segfault" } }, unsure: true });
    // A CLI root lacks isn't asked about.
    expect(asked).toEqual(["claude", "codex"]);
    // Nothing known of the agents' own, or a list from before they were asked: no version, never root's.
    const none = { claude: { version: "unknown" }, codex: { version: "unknown" } };
    expect((await look()).found).toMatchObject(none);
    expect((await look(found, structuredClone(found))).found).toMatchObject(none);
    // Root's own look couldn't tell either, so what it says is the agents' last.
    expect((await look(last, last)).found).toMatchObject(last);
  } finally {
    for (const command of ["claude", "codex"]) setCliPick(command, undefined);
  }
});

test("a launch that couldn't start at all (no setpriv) never takes a CLI from the agents", async () => {
  const home = runnerHome([ANA]);
  const gone: RunAs = async () => ({
    status: null,
    stdout: "",
    error: Object.assign(new Error("spawn /usr/bin/setpriv ENOENT"), { code: "ENOENT" }),
  });
  const reached = await agentsReach(found, home, gone);
  expect(Object.keys(reached.found)).toEqual(["claude", "codex"]);
  expect(reached.unsure).toBe(true);
});

test("the copy the agents reach, for the runner's own copies: none until every agent can start one", async () => {
  const home = runnerHome([ANA]);
  expect(await agentsCopy("codex", home, computer({ "/root/.local/bin/codex": [] }).run)).toBeNull();
  expect(await agentsCopy("codex", home, computer({ "/usr/local/bin/codex": "all" }).run)).toBe("codex 1.2.3");
});

test("the computer's list is what the agents reach, look after look", async () => {
  const runAsRoot = async (command: string): Promise<RunResult> =>
    command.endsWith("codex")
      ? { status: 0, stdout: "codex-cli 0.190.0\n" }
      : { status: null, stdout: "", error: Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }) };
  const home = runnerHome([ANA]);
  const { run } = computer({ "/root/.local/bin/codex": [] });
  const executors = cachedExecutors({ run: runAsRoot, reach: (f) => agentsReach(f, home, run) });
  expect(await executors.ready()).toEqual({ broken: { codex: CLI_HOME_ONLY } });
});

test("a slow look as an agent after a good one: the server is never told root's version", async () => {
  const home = runnerHome([ANA]);
  const root = async (command: string, args: string[]): Promise<RunResult> =>
    command === "grok" && args[0] === "--version"
      ? { status: 0, stdout: "grok 1.3.0\n" }
      : { status: 127, stdout: "", stderr: "" };
  let slow = false;
  const told: (string | undefined)[] = [];
  const { run } = computer({ "/usr/local/bin/grok": "all" });
  const executors = cachedExecutors({
    run: root,
    reach: (f, prev) =>
      agentsReach(f, home, async (...a) => (slow ? { status: null, stdout: "", error: 1 } : run(...a)), prev),
    onChange: (f) => told.push(f.grok?.version),
  });
  await executors.ready();
  slow = true;
  expect((await executors.fresh()).grok?.version).toBe("grok 1.2.3");
  expect(told).toEqual(["grok 1.2.3"]);
});

test.each([
  [126, "Text file busy"],
  [127, "No such file or directory"],
])(
  "one look the agents couldn't start a listed CLI at (exit %i) keeps it; a later one takes it away",
  async (status, why) => {
    const home = runnerHome([ANA]);
    // Root finds Grok Build at every look: only the agents' own look misses it.
    const root = async (command: string, args: string[]): Promise<RunResult> =>
      command === "grok" && args[0] === "--version"
        ? { status: 0, stdout: "grok 1.2.3\n" }
        : { status: 127, stdout: "", stderr: "" };
    let missing = false;
    let now = 0;
    const told: object[] = [];
    const log: string[] = [];
    const { run } = computer({ "/usr/local/bin/grok": "all" });
    const executors = cachedExecutors({
      now: () => now,
      run: root,
      reach: (f, prev) =>
        agentsReach(
          f,
          home,
          async (...a) =>
            missing ? { status, stdout: "", stderr: `setpriv: failed to execute grok: ${why}\n` } : run(...a),
          prev,
        ),
      onChange: (f) => told.push(f),
      log: (line) => log.push(line),
    });
    const good = { grok: { version: "grok 1.2.3" } };
    expect(await executors.ready()).toMatchObject(good);
    const read = `the agents' look: exit ${status}, "setpriv: failed to execute grok: ${why}", at `;
    missing = true;
    const kept = await executors.fresh();
    expect(kept).toMatchObject(good);
    expect(kept.broken).toBeUndefined();
    expect(told).toHaveLength(1);
    expect(log).toHaveLength(1);
    expect(log[0]).toStartWith(`grok wasn't found, and stays until a later look says so too (${read}`);
    now += EXECUTORS_RETRY_MS;
    expect(await executors.fresh()).toEqual({ broken: { grok: CLI_HOME_ONLY } });
    expect(told).toHaveLength(2);
    expect(log[1]).toStartWith(`grok left the programs here (${read}`);
  },
);

test("the computer's list says the version the agents start, not the newer one root picked for itself", async () => {
  const home = runnerHome([ANA]);
  writeFileSync(path.join(home, "codex"), "#!/bin/sh\n", { mode: 0o755 });
  setCliPick("codex", path.join(home, "codex"));
  try {
    const image = { "/usr/local/bin/codex": "all", "/usr/local/bin/grok": "all" } as const;
    const root = {
      codex: { version: "codex-cli 1.3.0", path: path.join(home, "codex"), loggedIn: true },
      grok: { version: "grok 1.3.0" },
    };
    const apart = computer(image);
    expect((await agentsReach(root, home, apart.run)).found).toEqual({
      codex: { ...root.codex, version: "codex 1.2.3" },
      grok: { version: "grok 1.2.3" },
    });
    // Codex named for the agents, Grok Build not.
    const theirs = `${AGENT_CLIS}/codex`;
    const moved = computer({ ...image, [theirs]: "all" }, [theirs]);
    expect((await agentsReach(root, home, moved.run)).found).toMatchObject({
      codex: { version: "codex 1.3.0" },
      grok: { version: "grok 1.2.3" },
    });
    // What the computer itself has is still told apart, so its newer image is seen.
    expect(await agentsCopy("codex", home, moved.run)).toBe("codex 1.2.3");
  } finally {
    setCliPick("codex", undefined);
  }
});

test("a copy is the agents' only when it answers one of them", async () => {
  const says =
    (r: RunResult): RunAs =>
    async () =>
      r;
  expect(await agentsStart("/copies/codex", says({ status: 0, stdout: "codex 1.3.0\n" }))).toBe(true);
  for (const r of [
    { status: 126, stdout: "" },
    { status: 1, stdout: "" },
    { status: null, stdout: "", error: 1 },
  ])
    expect(await agentsStart("/copies/codex", says(r))).toBe(false);
});

test.if(process.platform !== "win32")(
  "a CLI that writes in its home to say its version can be the agents'",
  async () => {
    const dir = tempDir("reach-home-");
    dirs.push(dir);
    const cli = path.join(dir, "opencode");
    writeFileSync(cli, '#!/bin/sh\nmkdir -p "$HOME/.local/share/opencode" && echo 2.6.7\n', { mode: 0o755 });
    const homes: string[] = [];
    // As `setpriv` runs it, minus the change of user: this process can't write in `/` either.
    const here: RunAs = async (argv, env) => {
      homes.push(env.HOME ?? "");
      const p = Bun.spawnSync(argv.slice(argv.indexOf("--") + 1), { env });
      return { status: p.exitCode, stdout: p.stdout.toString() };
    };
    expect(await agentsStart(cli, here)).toBe(true);
    expect(homes[0]).toStartWith(os.tmpdir());
    expect(existsSync(homes[0] as string)).toBe(false);
  },
);

test("a Codex in the runner's own home is never the one the agents are given", () => {
  const root = tempDir("root-");
  dirs.push(root);
  const shared = tempDir("usr-bin-");
  dirs.push(shared);
  for (const dir of [path.join(root, ".local", "bin"), shared]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "codex"), "#!/bin/sh\n", { mode: 0o755 });
  }
  const pathList = `${path.join(root, ".local", "bin")}:${shared}`;
  expect(codexCandidates(pathList, "linux", undefined, null)[0]).toBe(path.join(root, ".local", "bin", "codex"));
  const forAgents = codexCandidates(pathList, "linux", undefined, root);
  expect(forAgents).toContain(path.join(shared, "codex"));
  expect(forAgents.filter((f) => f.startsWith(`${root}/`))).toEqual([]);
});
