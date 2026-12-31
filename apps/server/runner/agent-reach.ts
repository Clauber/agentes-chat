import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { chown, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CLI_HOME_ONLY, CLI_NAMES, type RunnerInfo } from "@agenteschat/adapters/machine-protocol";
import { AGENT_PATH, type AgentUser, PROBE_AGENT_UID, readAgentUsers, SETPRIV, systemLauncher } from "./agent-users";
import { CLI_COMMAND } from "./cli-copies";
import {
  answerOf,
  type ExecutorsLook,
  execResult,
  isExecutable,
  pickedCli,
  pickedCodex,
  type RunResult,
  realFile,
  resolveCommand,
  versionLine,
} from "./executors";
import { AGENT_CLIS } from "./service";

type Executors = NonNullable<RunnerInfo["executors"]>;

/**
 * System mode: root's look finds the CLIs on root's PATH and in root's own install folders, which no agent's user can
 * reach. Each CLI root found is run again (`<command> --version`) the way an agent starts it: first as a stand-in
 * agent (no groups, the PATH every agent shares), which every agent can do at least as well; only when that misses,
 * as each agent's own user through its launcher (its groups, its PATH with its own `~/.local/bin`). One that some agent
 * can't start isn't the computer's for its agents: `CLI_HOME_ONLY`, never ready. The version the computer tells is the
 * one that run answered, not root's: root may run a newer copy of its own (`CliCopies`), which the agents don't have.
 */

/** Runs `argv` with exactly `env`; the result as a look reads it. */
export type RunAs = (argv: string[], env: Record<string, string>) => Promise<RunResult>;

const STAND_IN = [SETPRIV, `--reuid=${PROBE_AGENT_UID}`, `--regid=${PROBE_AGENT_UID}`, "--clear-groups", "--"];
const STAND_IN_ENV = { PATH: `${AGENT_CLIS}:${AGENT_PATH}`, LANG: "C.UTF-8" };
/** Without the runner's own copies the agents run: what the computer itself has for them. */
const withoutPicks = (env: Record<string, string>) => ({
  ...env,
  PATH: (env.PATH ?? "").replace(`${AGENT_CLIS}:`, ""),
});

/**
 * `setpriv` found nothing this user may run by that name (127), or couldn't start what it found (126: one this user may
 * not run, but also a file still being written, or the system short of something); its words say which. A launch that
 * failed itself (no `setpriv`) says nothing of the CLI: it never takes a CLI from the agents.
 */
const unreached = (r: RunResult) => r.status === 126 || r.status === 127;

const execAs: RunAs = ([file = "", ...args], env) =>
  new Promise((resolve) => {
    execFile(file, args, { env, cwd: "/", encoding: "utf8", timeout: 8000, maxBuffer: 1024 * 1024 }, (err, out, e) =>
      resolve(execResult(err, out, e)),
    );
  });

/** A home of the stand-in's own while `use` runs: OpenCode writes in its home even to say its version. */
async function withStandInHome<T>(use: (home: string) => Promise<T>): Promise<T> {
  // On a full disk the look goes on without one.
  const home = await mkdtemp(path.join(os.tmpdir(), "agentes-reach-")).catch(() => null);
  if (!home) return use("/");
  try {
    if (process.getuid?.() === 0) await chown(home, PROBE_AGENT_UID, PROBE_AGENT_UID).catch(() => undefined);
    return await use(home);
  } finally {
    await rm(home, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** `command --version` as the agents run it: the first agent that can't start it, else the stand-in's answer. */
export async function agentsVersion(
  command: string,
  users: readonly AgentUser[],
  run: RunAs = execAs,
  envOf: (env: Record<string, string>) => Record<string, string> = (env) => env,
): Promise<RunResult> {
  const first = await withStandInHome((HOME) =>
    run([...STAND_IN, command, "--version"], envOf({ ...STAND_IN_ENV, HOME })),
  );
  if (!unreached(first) || users.length === 0) return first;
  let last = first;
  for (const u of users) {
    const l = systemLauncher(u, false);
    last = await run([...l.prefix, command, "--version"], envOf(l.env));
    if (unreached(last)) return last;
  }
  return last;
}

/**
 * The version line every agent starts the computer's own `command` at, the runner's copies left out; null when one of
 * them can't (or it said nothing for sure).
 */
export async function agentsCopy(command: string, home: string, run?: RunAs): Promise<string | null> {
  const r = await agentsVersion(command, readAgentUsers(home), run, withoutPicks);
  return r.status === 0 && !r.error ? versionLine(r) : null;
}

/** Whether an agent's user can start the copy at `file`: it answers its version. */
export async function agentsStart(file: string, run?: RunAs): Promise<boolean> {
  const r = await agentsVersion(file, [], run);
  return r.status === 0 && !r.error;
}

/**
 * The file the agents start `command` at, by root's own look and never by an agent's word: the one on the PATH every
 * agent shares. Null when only an agent's own folders have it.
 */
export const agentsFile = (command: string, dirs: readonly string[] = STAND_IN_ENV.PATH.split(":")): string | null =>
  dirs.map((dir) => path.join(dir, command)).find(isExecutable) ?? null;

/** The program behind it (`agentsFile`), its links followed. */
export function agentsProgram(command: string, dirs?: readonly string[]): string | null {
  const file = agentsFile(command, dirs);
  try {
    return file ? realpathSync(file) : null;
  } catch {
    return null;
  }
}

/**
 * `found` as the agents reach it: each CLI at the version they start, and one some agent can't start leaves the list
 * for `broken[cli] = CLI_HOME_ONLY`. One whose check couldn't tell (a timeout, a crash) makes the look `unsure`: it
 * stays at the version they started at the last look (`prev`), never at root's unless both start the same program. One
 * they started at the last look and can't now is in `gone` too, with every answer it got.
 */
export async function agentsReach(
  found: Executors,
  home: string,
  run?: RunAs,
  prev: Executors = {},
): Promise<ExecutorsLook> {
  const users = readAgentUsers(home);
  const out: Executors = { ...found };
  const broken = { ...found.broken };
  const gone: NonNullable<ExecutorsLook["gone"]> = {};
  let unsure = false;
  for (const cli of CLI_NAMES) {
    const entry = found[cli];
    if (!entry) continue;
    const command = CLI_COMMAND[cli];
    const answers = new Set<string>();
    const ask: RunAs = async (argv, env) => {
      const r = await (run ?? execAs)(argv, env);
      if (unreached(r)) answers.add(answerOf(r));
      return r;
    };
    let r = await agentsVersion(command, users, ask);
    let file = agentsProgram(command);
    // Codex is also looked for past the PATH (`codexCandidates`), by an agent's worker as by root.
    const elsewhere = cli === "codex" ? pickedCodex() : undefined;
    if (unreached(r) && elsewhere && elsewhere !== pickedCli(command)) {
      r = await agentsVersion(elsewhere, users, ask);
      file = elsewhere;
    }
    if (unreached(r)) {
      delete out[cli];
      broken[cli] = CLI_HOME_ONLY;
      if (prev[cli])
        gone[cli] = `the agents' look: ${[...answers].join(", then ")}, at ${file ?? "no file on their PATH"}`;
      continue;
    }
    const version = r.status === 0 && !r.error ? versionLine(r).replace(/^opencode\s+/, "") : "";
    const theirs = entry.path && file ? { path: file } : {};
    if (/\d+\.\d+/.test(version)) {
      out[cli] = { ...entry, version, ...theirs };
      continue;
    }
    unsure = true;
    // The same program as root's, or root's look couldn't tell either and kept the agents' last.
    if (entry === prev[cli] || (file && file === realFile(resolveCommand(command)))) continue;
    // A list kept from before the agents were asked says root's own version: that isn't theirs.
    const last = prev[cli]?.version;
    out[cli] = { ...entry, version: last && last !== entry.version ? last : "unknown", ...theirs };
  }
  if (Object.keys(broken).length) out.broken = broken;
  return { found: out, unsure, ...(Object.keys(gone).length ? { gone } : {}) };
}
