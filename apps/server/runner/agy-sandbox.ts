import type { EventEmitter } from "node:events";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { isAppArmorPath } from "@agenteschat/adapters/machine-protocol";
import { killTree } from "./exec";
import { cliSpawn } from "./executors";
import { readSmallJson, writeJson } from "./json-file";
import type { Spawn } from "./scope-gate";

/**
 * Whether the Antigravity CLI's terminal sandbox starts on this Linux computer (ADR 0143, addendum of 2026-12-27).
 * Ubuntu 24.04 and later, and most containers, keep ordinary users from making the namespaces it is built of. There the
 * CLI refuses every command of a headless turn and ends that turn with nothing said, so the model is told to use our
 * `run_code` instead and the apps say what to run on the computer.
 *
 * The CLI answers for itself, with no model asked: `agy --mode auto -p /config` warns that Auto mode "is not
 * available" and why, and it knows a computer whose AppArmor lets this one program through, which no check of ours
 * from outside it would. It answers only signed in, so a turn asks, on its own account and as the user turns run as,
 * and never waits for the answer.
 */
export interface AgySandboxState {
  starts: boolean;
  /**
   * AppArmor alone holds it: the program a profile has to let through, as AppArmor names it (the copy the runner
   * fetches lives in a folder of its version, any of which is meant).
   */
  profile?: string;
}

/** How long an answer is believed: a computer that holds it is asked again soon, since its owner may have fixed it. */
const TTL_MS = { starts: 24 * 60 * 60_000, held: 10 * 60_000 } as const;
const LOOK_MS = 15_000;
/** The profile the computer's page has its owner write (`geminiHeldWayOut`): an answer from before it says nothing. */
const PROFILE_FILE = "/etc/apparmor.d/agy";

const WARNING = /--mode auto is not available: ([^\n]*)/;
/** The reasons that are the computer's; any other (a plan without Auto mode) says nothing about the sandbox. */
const NO_NAMESPACES = /namespace|apparmor|sandbox probe|setup process/i;

/** The held answer where AppArmor alone holds `program`; null: no program known, or none a profile can name. */
export function heldByAppArmor(program: string | null): AgySandboxState {
  const profile = program?.replace(/\/clis\/antigravity-[^/]+\//, "/clis/antigravity-*/");
  return { starts: false, ...(isAppArmorPath(profile) ? { profile } : {}) };
}

/** What the CLI said of its sandbox (its exit code and `stderr`); null when that says nothing for sure. */
export function agySandboxSaid(status: number | null, stderr: string, program: string): AgySandboxState | null {
  if (status !== 0) return null;
  const why = WARNING.exec(stderr)?.[1];
  if (!why) return { starts: true };
  if (!NO_NAMESPACES.test(why)) return null;
  return heldByAppArmor(/apparmor/i.test(why) ? program : null);
}

/** One look at the CLI, started as the turns' own (`spawn`) and stopped after `LOOK_MS`. */
function look(spawn: Spawn, run: { file: string; args: string[] }, opts: { env: NodeJS.ProcessEnv; cwd: string }) {
  return new Promise<{ status: number | null; stderr: string }>((resolve) => {
    const child = spawn(run.file, run.args, { ...opts, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (c: Buffer) => {
      stderr = `${stderr}${c}`.slice(-8000);
    });
    const timer = setTimeout(() => killTree(child, "SIGKILL"), LOOK_MS);
    const end = (status: number | null) => {
      clearTimeout(timer);
      resolve({ status, stderr });
    };
    const proc = child as unknown as EventEmitter;
    proc.on("error", () => end(null));
    proc.on("close", (code: number | null) => end(code));
  });
}

/** Where the last answer is kept in a runner's home. */
export const agySandboxFile = (home: string) => path.join(home, "agy-sandbox.json");

/** An answer as it was kept, checked; null when it isn't one. */
function parseAgySandbox(v: unknown): AgySandboxState | null {
  const o = v as { starts?: unknown; profile?: unknown } | null;
  if (typeof o !== "object" || o === null || typeof o.starts !== "boolean") return null;
  return { starts: o.starts, ...(!o.starts && isAppArmorPath(o.profile) ? { profile: o.profile } : {}) };
}

/** The last answer, kept in `file` across restarts. */
export class AgySandbox {
  private kept: (AgySandboxState & { at: number }) | null;
  private askedAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
    private readonly profileFile = PROFILE_FILE,
  ) {
    const v = readSmallJson(file, 4096) as { at?: unknown } | null;
    const state = parseAgySandbox(v);
    this.kept = state && typeof v?.at === "number" ? { ...state, at: v.at } : null;
  }

  /** What it said last; null while nobody asked, or since the owner wrote the profile that lets it through. */
  get state(): AgySandboxState | null {
    return this.believed;
  }

  private get believed() {
    return this.kept?.starts === false && this.profiledSince(this.kept.at) ? null : this.kept;
  }

  private profiledSince(at: number) {
    try {
      return statSync(this.profileFile).mtimeMs > at;
    } catch {
      return false;
    }
  }

  keep(state: AgySandboxState) {
    this.kept = { ...state, at: this.now() };
    try {
      writeJson(this.file, this.kept);
    } catch {}
  }

  /** Asks the CLI when the last answer is old, one look at a time; null when it wasn't asked or didn't tell. */
  async ask(bin: string, spawn: Spawn, opts: { env: NodeJS.ProcessEnv; cwd: string }): Promise<AgySandboxState | null> {
    const now = this.now();
    const kept = this.believed;
    if (kept && now - kept.at < (kept.starts ? TTL_MS.starts : TTL_MS.held)) return null;
    if (now - this.askedAt < TTL_MS.held && !this.profiledSince(this.askedAt)) return null;
    this.askedAt = now;
    const run = cliSpawn([bin], ["--mode", "auto", "-p", "/config"], opts.env.PATH);
    let program = run.file;
    try {
      program = realpathSync(run.file);
    } catch {}
    const { status, stderr } = await look(spawn, run, opts);
    const said = agySandboxSaid(status, stderr, program);
    if (said) this.keep(said);
    return said;
  }
}
