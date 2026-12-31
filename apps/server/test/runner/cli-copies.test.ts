import { afterEach, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { type CliFetchState, MACHINE_PROTOCOL_VERSION } from "@agenteschat/adapters/machine-protocol";
import { checkCliReleases } from "@agenteschat/engine";
import { CLI_NO_SELF_UPDATE, CLI_PINS, type CliPins, type PinCli } from "@agenteschat/providers/cli-pins";
import { ANTIGRAVITY_NEON_CLI, cliVersionAtLeast } from "@agenteschat/providers/plans";
import { agentsFile } from "../../runner/agent-reach";
import {
  CLI_COMMAND,
  CliCopies,
  type CliCopiesOptions,
  COPY_STAMP,
  confinedCopy,
  copiesRunning,
  copiesToRemove,
  holdCliSelfUpdates,
  KEEP_COPIES,
  KEEP_COPY_MS,
  PIN_JITTER_MS,
  PROGRESS_STEP,
  pinJitterMs,
  progressGate,
  RETRY_MS,
  stampOf,
  systemCopy,
  unpackCommand,
} from "../../runner/cli-copies";
import { connectUrl } from "../../runner/config";
import { RunnerConnection } from "../../runner/connection";
import { cliSpawn, pickedCli, pickedLaunch, resolveCommand, setCliPick } from "../../runner/executors";
import { createLogger } from "../../src/logger";
import { createOperatorApp } from "../../src/operator/app";
import { type Browser, browser, createTestServer, listen, pairComputer, seedOrg, signUp } from "../harness";
import { removeDirs, tempDir } from "./helpers";

/*
 * The one way the runner gets its coding CLIs (ADR 0228 §6): a pinned build per CLI and system, its hash checked,
 * fetched where the person's own is older or missing and the CLI is wanted, told as it goes.
 */

const dirs: string[] = [];
afterEach(() => {
  for (const command of Object.values(CLI_COMMAND)) setCliPick(command, undefined);
  removeDirs(dirs.splice(0));
});

/** A vendor's build: a tarball with one program that says its version. */
function tarball(program: string, version: string) {
  const src = tempDir("cli-src-");
  dirs.push(src);
  mkdirSync(path.dirname(path.join(src, program)), { recursive: true });
  writeFileSync(path.join(src, program), `#!/bin/sh\necho "${program} ${version}"\n`, { mode: 0o755 });
  const file = path.join(src, "cli.tar.gz");
  execFileSync("tar", ["-czf", file, "-C", src, program]);
  const bytes = readFileSync(file);
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

/** Pins where every CLI has a `linux-x64` build at a test address (the Antigravity CLI's is the tarball). */
function pinsFor(made: { sha256: string }, version = "9.9.9"): CliPins {
  const pin = (cli: PinCli) => ({
    version,
    builds: {
      "linux-x64": {
        url: `https://downloads.example/${cli}.tar.gz`,
        hash: { algorithm: "sha256" as const, value: made.sha256 },
        archive: "tar.gz" as const,
        executable: "antigravity",
      },
    },
  });
  return {
    claude: pin("claude"),
    codex: pin("codex"),
    cursor: pin("cursor"),
    opencode: pin("opencode"),
    grok: pin("grok"),
    antigravity: pin("antigravity"),
    devin: pin("devin"),
    git: pin("git"),
  };
}

function copies(over: Partial<CliCopiesOptions> & { bytes?: Buffer; sha256?: string; wanted?: PinCli[] } = {}) {
  const home = tempDir("cli-home-");
  dirs.push(home);
  const made = over.bytes ? { bytes: over.bytes, sha256: over.sha256 ?? "" } : tarball("antigravity", "9.9.9");
  const fetched: string[] = [];
  const changes: number[] = [];
  const logs: string[] = [];
  const told: [PinCli, CliFetchState][] = [];
  const wanted = over.wanted ?? ["antigravity"];
  const cli = new CliCopies({
    home,
    log: (l) => logs.push(l),
    inUse: (c) => wanted.includes(c),
    onChange: () => changes.push(1),
    onFetch: (c, s) => told.push([c, s]),
    pins: pinsFor(made),
    platform: "linux-x64",
    own: async () => null,
    fetch: (async (url: string) => {
      fetched.push(url);
      return new Response(made.bytes, { headers: { "content-length": String(made.bytes.length) } });
    }) as unknown as typeof fetch,
    ...over,
  });
  return { cli, home, fetched, changes, logs, told };
}

test.skipIf(process.platform === "win32")(
  "a desktop workspace uses the prepared CLI immediately, ignoring a server's download list",
  async () => {
    const app = copies({ wanted: [] });
    const space = copies({ wanted: [], preparedHome: app.home });
    expect(await app.cli.ready("codex")).toBe(false);
    expect(app.fetched).toEqual([]);
    await app.cli.ensure("codex");
    expect(await app.cli.ready("codex")).toBe(true);
    setCliPick("codex", undefined);
    await space.cli.setPins(pinsFor(tarball("antigravity", "10.0.0"), "10.0.0"));
    await space.cli.pickPrepared();
    expect(pickedCli("codex")).toBe(app.cli.file("codex") ?? undefined);
    expect(await space.cli.ready("codex")).toBe(true);
    expect(space.fetched).toEqual([]);
    expect(existsSync(path.join(space.home, "cli-pins.json"))).toBe(false);
    expect(existsSync(path.join(space.home, "clis"))).toBe(false);
  },
);

test.skipIf(process.platform === "win32")(
  "a damaged app copy fails its probe and can be replaced without touching the person's install",
  async () => {
    const app = copies({ wanted: [] });
    await app.cli.ensure("claude");
    writeFileSync(app.cli.file("claude") as string, "#!/bin/sh\nexit 1\n");
    expect(await app.cli.ready("claude")).toBe(false);
    await app.cli.ensure("claude", true);
    expect(await app.cli.ready("claude")).toBe(true);
    expect(app.fetched).toHaveLength(2);
  },
);

test("a desktop program declined in setup is not downloaded just because an older one is on PATH", async () => {
  const app = copies({ wanted: [] });
  const space = copies({
    wanted: [],
    preparedHome: app.home,
    own: async (name) => (name === "codex" ? { file: "/usr/bin/codex", version: "0.0.1" } : null),
  });
  await space.cli.check();
  expect(space.fetched).toHaveLength(0);
});

test("a CLI wanted here with no copy of the person's: the pinned build, checked, runs every call of its command", async () => {
  const { cli, fetched, changes, told } = copies();
  await cli.check();
  const file = cli.file("antigravity") as string;
  expect(fetched).toEqual(["https://downloads.example/antigravity.tar.gz"]);
  expect(pickedCli("agy")).toBe(file);
  expect(resolveCommand("agy")).toBe(file);
  expect(execFileSync(file, { encoding: "utf8" }).trim()).toBe("antigravity 9.9.9");
  expect(changes).toHaveLength(1);
  expect(told[0]).toEqual(["antigravity", { state: "fetching", version: "9.9.9", done: 0, total: null }]);
  expect(told.at(-1)).toEqual(["antigravity", { state: "ready", version: "9.9.9" }]);
  expect(cli.info().fetch.antigravity).toEqual({ state: "ready", version: "9.9.9" });
  // Already there: nothing fetched again, nothing to tell.
  await cli.check();
  expect(fetched).toHaveLength(1);
  expect(changes).toHaveLength(1);
});

test("system mode: the agents' copy is root's alone to change, linked onto every agent's PATH where nothing else is", async () => {
  // An archive whose files say anyone may write them (tar run as root keeps that).
  const src = tempDir("cli-src-");
  dirs.push(src);
  writeFileSync(path.join(src, "antigravity"), '#!/bin/sh\necho "antigravity 9.9.9"\n', { mode: 0o777 });
  mkdirSync(path.join(src, "lib"), { mode: 0o777 });
  writeFileSync(path.join(src, "lib", "part.js"), "", { mode: 0o666 });
  chmodSync(path.join(src, "antigravity"), 0o777);
  chmodSync(path.join(src, "lib"), 0o777);
  chmodSync(path.join(src, "lib", "part.js"), 0o666);
  const file = path.join(src, "cli.tar.gz");
  execFileSync("tar", ["-czf", file, "-C", src, "antigravity", "lib"]);
  const bytes = readFileSync(file);
  const bin = tempDir("bin-");
  dirs.push(bin);
  const { cli } = copies({ bytes, sha256: createHash("sha256").update(bytes).digest("hex"), shared: { bin } });
  expect(cli.forAgents).toBe(true);
  // As root's tar would, the archive's modes kept as they are.
  const umask = process.umask(0);
  try {
    await cli.check();
  } finally {
    process.umask(umask);
  }
  const copy = cli.file("antigravity") as string;
  const dir = path.dirname(copy);
  // Nobody but its owner writes there; everyone reads, and enters its folders.
  for (const f of [path.dirname(dir), dir, copy, path.join(dir, "lib"), path.join(dir, "lib", "part.js")]) {
    expect({ f, write: statSync(f).mode & 0o022 }).toEqual({ f, write: 0 });
    expect({ f, read: statSync(f).mode & 0o004 }).toEqual({ f, read: 0o004 });
  }
  expect(readlinkSync(path.join(bin, "agy"))).toBe(copy);
  expect(execFileSync(path.join(bin, "agy"), { encoding: "utf8" }).trim()).toBe("antigravity 9.9.9");
  // Someone's own `agy` there stays as it is.
  setCliPick("agy", undefined);
  const theirs = tempDir("bin-");
  dirs.push(theirs);
  writeFileSync(path.join(theirs, "agy"), "#!/bin/sh\n", { mode: 0o755 });
  const kept = copies({ bytes, sha256: createHash("sha256").update(bytes).digest("hex"), shared: { bin: theirs } });
  await kept.cli.check();
  expect(lstatSync(path.join(theirs, "agy")).isSymbolicLink()).toBe(false);
  // The runner's own link to an older copy moves to the new one.
  setCliPick("agy", undefined);
  const again = copies({ bytes, sha256: createHash("sha256").update(bytes).digest("hex"), shared: { bin } });
  rmSync(path.join(bin, "agy"));
  symlinkSync(path.join(again.home, "clis", "antigravity-1.0.0", "antigravity"), path.join(bin, "agy"));
  await again.cli.check();
  expect(readlinkSync(path.join(bin, "agy"))).toBe(again.cli.file("antigravity") as string);
});

test("system mode: a new pin replaces the runner's older copy the agents reach", async () => {
  const bin = tempDir("bin-");
  dirs.push(bin);
  // The agents reach whatever `bin/agy` is (`agentsCopy` claims the pinned version for any copy they start).
  const reach = async (_: PinCli, pinned: string) =>
    existsSync(path.join(bin, "agy")) ? { file: "agy", version: pinned } : null;
  const { cli, home, fetched } = copies({ shared: { bin }, own: reach });
  const older = path.join(home, "clis", "antigravity-1.0.0", "antigravity");
  mkdirSync(path.dirname(older), { recursive: true });
  writeFileSync(older, '#!/bin/sh\necho "antigravity 1.0.0"\n', { mode: 0o755 });
  symlinkSync(older, path.join(bin, "agy"));
  await cli.check();
  expect(fetched).toEqual(["https://downloads.example/antigravity.tar.gz"]);
  expect(readlinkSync(path.join(bin, "agy"))).toBe(cli.file("antigravity") as string);
  // Kept as the previous copy: a turn started on it may run it again by its path.
  expect(existsSync(older)).toBe(true);
  // At this pin now: nothing fetched again.
  await cli.check();
  expect(fetched).toHaveLength(1);
});

test("the person's own copy: an older one is replaced for the runner, one at the pin or newer runs as it is", async () => {
  const older = copies({
    wanted: [],
    own: async (c) => (c === "antigravity" ? { file: "/usr/local/bin/agy", version: "agy 1.5.0" } : null),
  });
  await older.cli.check();
  expect(pickedCli("agy")).toBe(older.cli.file("antigravity") as string);
  setCliPick("agy", undefined);
  const newer = copies({ own: async () => ({ file: "/usr/local/bin/agy", version: "10.0.1" }) });
  await newer.cli.check();
  expect(newer.fetched).toHaveLength(0);
  expect(pickedCli("agy")).toBeUndefined();
});

test("a snap's copy, however new, is never the person's own: the pinned build runs, and the log says why once", async () => {
  const snap = async (c: PinCli) => (c === "antigravity" ? { file: "/snap/bin/agy", version: "agy 10.0.1" } : null);
  const { cli, fetched, logs } = copies({ wanted: [], own: snap });
  await cli.check();
  expect(fetched).toEqual(["https://downloads.example/antigravity.tar.gz"]);
  expect(pickedCli("agy")).toBe(cli.file("antigravity") as string);
  expect(resolveCommand("agy")).toBe(cli.file("antigravity") as string);
  await cli.ensure("antigravity");
  await cli.check();
  expect(fetched).toHaveLength(1);
  expect(logs.filter((l) => l.includes("/snap/bin/agy is a snap"))).toHaveLength(1);
  expect(confinedCopy("/snap/bin/agy")).toBe(true);
  expect(confinedCopy("/usr/local/bin/agy")).toBe(false);
});

test("a download that isn't the pinned build is never used, says why, and waits before trying again", async () => {
  let now = 1_000_000;
  const { cli, fetched, told } = copies({
    sha256: "0".repeat(64),
    bytes: tarball("antigravity", "6.6.6").bytes,
    now: () => now,
  });
  await cli.check();
  expect(existsSync(cli.file("antigravity") as string)).toBe(false);
  expect(pickedCli("agy")).toBeUndefined();
  expect(told.at(-1)).toEqual(["antigravity", { state: "failed", version: "9.9.9", reason: "hash_mismatch" }]);
  await cli.check();
  expect(fetched).toHaveLength(1);
  now += RETRY_MS + 1;
  await cli.check();
  expect(fetched).toHaveLength(2);
});

test("a sign-in or a turn gets its CLI at once; a failure reads in words; the person's own new enough needs nothing", async () => {
  const { cli, fetched } = copies({ wanted: [] });
  await cli.ensure("antigravity");
  expect(fetched).toHaveLength(1);
  expect(pickedCli("agy")).toBe(cli.file("antigravity") as string);
  await cli.ensure("antigravity");
  expect(fetched).toHaveLength(1);
  setCliPick("agy", undefined);
  const broken = copies({ wanted: [], sha256: "0".repeat(64), bytes: tarball("antigravity", "6.6.6").bytes });
  await expect(broken.cli.ensure("antigravity")).rejects.toThrow(
    "Couldn't get the Antigravity CLI ready on this computer: the download didn't match the vendor's build",
  );
  const own = copies({ own: async () => ({ file: "/usr/local/bin/agy", version: "agy 9.9.9" }) });
  await own.cli.ensure("antigravity");
  expect(own.fetched).toHaveLength(0);
});

test("no build for this system: nothing fetchable, and a turn says so", async () => {
  const { cli, fetched } = copies({ platform: "win32-arm64" });
  expect(cli.info().fetchable).toEqual([]);
  await cli.check();
  expect(fetched).toHaveLength(0);
  await expect(cli.ensure("antigravity")).rejects.toThrow("there is no build of it for this computer's system");
  expect(cli.retry("antigravity")).toEqual({ state: "failed", version: "9.9.9", reason: "no_build" });
});

test("Try again: a fetch starts at once even right after a failure", async () => {
  const { cli, fetched } = copies({ sha256: "0".repeat(64), bytes: tarball("antigravity", "6.6.6").bytes });
  await cli.check();
  expect(fetched).toHaveLength(1);
  cli.retry("antigravity");
  await new Promise((r) => setTimeout(r, 50));
  expect(fetched).toHaveLength(2);
});

test("once the new copy runs, earlier ones a turn may still start stay and the rest go; the new one moves in whole", async () => {
  const now = 10 * KEEP_COPY_MS;
  const { cli, home } = copies({ now: () => now });
  const copy = (version: string, at: number) => {
    const dir = path.join(home, "clis", `antigravity-${version}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "antigravity"), `#!/bin/sh\necho "antigravity ${version}"\n`, { mode: 0o755 });
    writeFileSync(path.join(dir, COPY_STAMP), String(at));
    // Its folder's time says nothing: the stamp does.
    utimesSync(dir, 1, 1);
    return dir;
  };
  const old = copy("1.0.10", now - KEEP_COPY_MS - 1);
  const recent = copy("1.0.9", now - 60_000);
  await cli.check();
  expect(existsSync(old)).toBe(false);
  expect(existsSync(recent)).toBe(true);
  // A turn started on the kept copy starts it again by its path.
  expect(execFileSync(path.join(recent, "antigravity"), { encoding: "utf8" }).trim()).toBe("antigravity 1.0.9");
  const file = cli.file("antigravity") as string;
  expect(existsSync(file)).toBe(true);
  expect(readFileSync(path.join(path.dirname(file), COPY_STAMP), "utf8")).toBe(String(now));
  expect(existsSync(`${path.dirname(file)}.${process.pid}.tmp`)).toBe(false);
});

test("a copy's age counts from when it stopped running as the pinned one, not from its fetch", async () => {
  let now = 1_000;
  const made = tarball("antigravity", "9.9.9");
  const { cli } = copies({ ...made, now: () => now });
  await cli.check();
  const first = path.dirname(cli.file("antigravity") as string);
  expect(readFileSync(path.join(first, COPY_STAMP), "utf8")).toBe("1000");
  now = 5 * KEEP_COPY_MS;
  await cli.setPins(pinsFor(made, "10.0.0"));
  await cli.check();
  expect(path.dirname(cli.file("antigravity") as string)).not.toBe(first);
  expect(readFileSync(path.join(first, COPY_STAMP), "utf8")).toBe(String(now));
});

test("which earlier copies go: running ones stay, then the latest few younger than a day, unknown ages last", () => {
  const now = 10 * KEEP_COPY_MS;
  const c = (dir: string, ago: number | null) => ({ dir, at: ago === null ? null : now - ago });
  expect(copiesToRemove([c("a", 1), c("b", 2), c("old", KEEP_COPY_MS)], new Set(), now)).toEqual(["old"]);
  // Running, it stays whatever its age, and counts toward no cap.
  expect(copiesToRemove([c("old", 9 * KEEP_COPY_MS)], new Set(["old"]), now)).toEqual([]);
  // Past the cap the ones that ran longest ago go; an unknown age stays, the first past the cap.
  const many = [c("unknown", null), c("a", 1), c("b", 2), c("c", 3), c("d", 4)];
  expect(KEEP_COPIES).toBe(3);
  expect(copiesToRemove(many, new Set(), now)).toEqual(["d", "unknown"]);
  expect(copiesToRemove([c("unknown", null)], new Set(), now)).toEqual([]);
  // Equal times: all kept under the cap, and past it the same one goes every time.
  const tied = ["x", "w", "z", "y"].map((d) => c(d, 5));
  expect(copiesToRemove(tied, new Set(), now)).toEqual(["z"]);
  expect(copiesToRemove(tied.slice(0, 3), new Set(), now)).toEqual([]);
});

test("a copy's time: its stamp, else its folder's, else unknown where the folder can't be read", async () => {
  const dir = tempDir("cli-copy-");
  dirs.push(dir);
  utimesSync(dir, 50, 50);
  expect(await stampOf(dir)).toBe(50_000);
  writeFileSync(path.join(dir, COPY_STAMP), "1234");
  expect(await stampOf(dir)).toBe(1234);
  writeFileSync(path.join(dir, COPY_STAMP), "garbage");
  utimesSync(dir, 50, 50);
  expect(await stampOf(dir)).toBe(50_000);
  expect(await stampOf(path.join(dir, "gone"))).toBeNull();
});

test("a copy some process runs, by its program, command line or a mapped file, is found", async () => {
  const proc = tempDir("proc-");
  dirs.push(proc);
  const [a, b, c, idle] = ["/r/clis/claude-1", "/r/clis/claude-2", "/r/clis/claude-3", "/r/clis/claude-4"];
  const pid = (n: string, files: Record<string, string>) => {
    mkdirSync(path.join(proc, n));
    for (const [name, text] of Object.entries(files)) {
      if (name === "exe") symlinkSync(text, path.join(proc, n, name));
      else writeFileSync(path.join(proc, n, name), text);
    }
  };
  pid("10", { exe: `${a}/claude` });
  pid("11", { exe: "/usr/bin/node", cmdline: `node\0${b}/index.js\0` });
  pid("12", { exe: "/usr/bin/node", cmdline: "node\0", maps: `7f00 r-xp 00000000 08:01 42 ${c}/lib.so\n` });
  // Only numbered entries are processes.
  pid("self", { exe: `${idle}/claude` });
  // A folder whose name only starts the same is another copy.
  pid("13", { exe: `${idle}0/claude` });
  expect(await copiesRunning([a, b, c, idle], proc)).toEqual(new Set([a, b, c]));
  expect(await copiesRunning([a], path.join(proc, "none"))).toEqual(new Set());
});

test("the server's pins replace the built-in ones and are kept for the next start; a bad one is ignored", async () => {
  const { cli, home } = copies({ wanted: [] });
  const made = tarball("antigravity", "9.9.10");
  await cli.setPins({ antigravity: pinsFor(made, "9.9.10").antigravity, codex: { version: "1", builds: "x" } });
  expect(cli.file("antigravity")).toContain("antigravity-9.9.10");
  const kept = JSON.parse(readFileSync(path.join(home, "cli-pins.json"), "utf8"));
  expect(Object.keys(kept)).toEqual(["antigravity"]);
  await cli.setPins({ antigravity: { version: "9.9.11", builds: { "linux-x64": { url: "http://plain.example" } } } });
  expect(cli.file("antigravity")).toContain("antigravity-9.9.10");
});

test("progress is told at most once a second, or every 5%", () => {
  let now = 0;
  const gate = progressGate(() => now);
  expect(gate(0, 100)).toBe(true);
  expect(gate(1, 100)).toBe(false);
  expect(gate(PROGRESS_STEP, 100)).toBe(true);
  now += 500;
  expect(gate(PROGRESS_STEP + 1, 100)).toBe(false);
  now += 600;
  expect(gate(PROGRESS_STEP + 2, 100)).toBe(true);
  // No total: by time only.
  const blind = progressGate(() => now);
  expect(blind(10, null)).toBe(true);
  expect(blind(10_000_000, null)).toBe(false);
});

test("every CLI the runner starts keeps from updating itself; a value already set stays", () => {
  const env: NodeJS.ProcessEnv = { DISABLE_AUTOUPDATER: "0" };
  holdCliSelfUpdates(env);
  expect(env.DISABLE_AUTOUPDATER).toBe("0");
  for (const [name, value] of Object.entries(CLI_NO_SELF_UPDATE))
    if (name !== "DISABLE_AUTOUPDATER") expect(env[name]).toBe(value);
});

test("the built-in pins: every CLI pinned, https and a hash for each build; the Antigravity CLI runs Gemini 4 Neon", () => {
  for (const [cli, pin] of Object.entries(CLI_PINS)) {
    expect(Object.keys(pin.builds).length).toBeGreaterThan(0);
    for (const b of Object.values(pin.builds)) {
      expect(b?.url.startsWith("https://")).toBe(true);
      expect(b?.hash.value).toMatch(b?.hash.algorithm === "sha512" ? /^[0-9a-f]{128}$/ : /^[0-9a-f]{64}$/);
      expect(b?.url).toContain(pin.version.split("-")[0] as string);
    }
    expect(cli in CLI_COMMAND).toBe(true);
  }
  expect(cliVersionAtLeast(CLI_PINS.antigravity.version, ANTIGRAVITY_NEON_CLI)).toBe(true);
});

test("a build made from another file of its package, started with files of its own: both kept with the pick", async () => {
  const made = tarball("antigravity", "9.9.9");
  const pins = pinsFor(made);
  // As MinGit's bash (a copy of `sh.exe` named `bash.exe`) and Cursor's Windows `node.exe` with its `index.js`.
  pins.antigravity.builds["linux-x64"] = {
    ...(pins.antigravity.builds["linux-x64"] as NonNullable<(typeof pins.antigravity.builds)["linux-x64"]>),
    executable: "bin/agy-copy",
    from: "antigravity",
    launch: ["antigravity"],
  };
  const { cli } = copies({ pins, bytes: made.bytes, sha256: made.sha256 });
  await cli.ensure("antigravity");
  const file = cli.file("antigravity") as string;
  expect(execFileSync(file, { encoding: "utf8" }).trim()).toBe("antigravity 9.9.9");
  expect(pickedCli("agy")).toBe(file);
  const launch = path.join(path.dirname(path.dirname(file)), "antigravity");
  expect(pickedLaunch("agy")).toEqual([launch]);
  // Every start of the command goes through the pick with its files first, on Windows as elsewhere.
  expect(cliSpawn(["agy"], ["-p", "hi"], "", "linux")).toEqual({ file, args: [launch, "-p", "hi"] });
  expect(cliSpawn(["agy"], ["-p", "hi"], "", "win32")).toMatchObject({ file, args: [launch, "-p", "hi"] });
});

test("a package that lacks the file its program is made from is refused, never half kept", async () => {
  const made = tarball("antigravity", "9.9.9");
  const pins = pinsFor(made);
  pins.antigravity.builds["linux-x64"] = {
    ...(pins.antigravity.builds["linux-x64"] as NonNullable<(typeof pins.antigravity.builds)["linux-x64"]>),
    executable: "bin/bash",
    from: "usr/bin/sh",
  };
  const { cli, told } = copies({ pins, bytes: made.bytes, sha256: made.sha256 });
  await expect(cli.ensure("antigravity")).rejects.toMatchObject({ code: "internal" });
  expect(told.at(-1)).toEqual(["antigravity", { state: "failed", version: "9.9.9", reason: "failed" }]);
  expect(existsSync(cli.file("antigravity") as string)).toBe(false);
});

test("Windows unpacks with its own tar.exe (bsdtar reads zips), never one on the PATH; Linux's zips need unzip", () => {
  const zip = { url: "https://x/y.zip", hash: { algorithm: "sha256" as const, value: "0".repeat(64) } };
  const build = { ...zip, archive: "zip" as const, strip: 1, executable: "node.exe" };
  expect(unpackCommand("a.zip", "out", build, "win32", { SystemRoot: "D:\\Win" })).toEqual([
    "D:\\Win\\System32\\tar.exe",
    ["-xf", "a.zip", "-C", "out", "--strip-components=1"],
  ]);
  expect(unpackCommand("a.zip", "out", build, "linux", {})).toEqual(["unzip", ["-q", "-o", "a.zip", "-d", "out"]]);
  expect(unpackCommand("a.tgz", "out", { ...build, archive: "tar.gz" }, "darwin", {})[0]).toBe("tar");
});

test("Git for Windows is fetched on Windows only, and only while Claude Code is wanted there", () => {
  const win = new CliCopies({
    home: "/nowhere",
    log: () => undefined,
    inUse: () => false,
    onChange: () => undefined,
    onFetch: () => undefined,
    platform: "win32-x64",
  });
  expect(win.info().fetchable).toContain("git");
  expect(win.file("git")).toMatch(/usr[\\/]bin[\\/]bash\.exe$/);
  const mac = new CliCopies({
    home: "/nowhere",
    log: () => undefined,
    inUse: () => false,
    onChange: () => undefined,
    onFetch: () => undefined,
    platform: "darwin-arm64",
  });
  expect(mac.info().fetchable).not.toContain("git");
  expect(mac.file("git")).toBeNull();
  expect(CLI_COMMAND.git).not.toBe("git");
});

test("a new pin's background fetch waits for this computer's moment, the same on every reconnect", async () => {
  const ids = ["0193aaaa-0000-4000-8000-000000000001", "0193aaaa-0000-4000-8000-000000000002", "x"];
  for (const id of ids) {
    expect(pinJitterMs(id)).toBe(pinJitterMs(id));
    expect(pinJitterMs(id)).toBeGreaterThanOrEqual(0);
    expect(pinJitterMs(id)).toBeLessThan(PIN_JITTER_MS);
  }
  expect(new Set(ids.map(pinJitterMs)).size).toBe(ids.length);
  expect(pinJitterMs(undefined)).toBe(0);

  let now = 1_000_000;
  const { cli, fetched } = copies({ jitterMs: () => 60_000, now: () => now });
  await cli.setPins(pinsFor(tarball("antigravity", "10.0.0"), "10.0.0"));
  await cli.check();
  expect(fetched).toEqual([]);
  now += 60_000;
  await cli.check();
  expect(fetched).toHaveLength(1);
});

/** A computer whose moment comes 25 minutes after a new pin, its clock moved by hand. */
function sleeper() {
  const made = tarball("antigravity", "10.0.0");
  const at = { now: 1_000_000, looks: 0, online: true, look: Promise.resolve() };
  const fetched: string[] = [];
  const { cli } = copies({
    jitterMs: () => 25 * 60_000,
    now: () => at.now,
    own: async (name) => {
      if (name === "devin") await at.look;
      if (name !== "antigravity") return null;
      at.looks++;
      return { file: "agy", version: "9.9.9" };
    },
    fetch: (async (url: string) => {
      fetched.push(url);
      if (!at.online) throw new TypeError("offline");
      return new Response(made.bytes);
    }) as unknown as typeof fetch,
  });
  /** The server's list, as each reconnect brings it, and what follows by itself. */
  const sent = async (version: string) => {
    await cli.setPins(pinsFor(made, version));
    await (cli as unknown as { running: Promise<void> | null }).running;
  };
  return { cli, at, made, fetched, sent };
}

test("a computer that slept past its moment fetches when it is sent the same pins again; before it, it waits", async () => {
  const { cli, at, fetched, sent } = sleeper();
  await sent("10.0.0");
  at.now += 5 * 60_000;
  await sent("10.0.0");
  expect(fetched).toEqual([]);

  at.now += 8 * 3600_000;
  await sent("10.0.0");
  expect(fetched).toHaveLength(1);
  expect(pickedCli("agy")).toBe(cli.file("antigravity") ?? undefined);

  // With nothing left to fetch, a reconnect looks at no CLI.
  at.looks = 0;
  await sent("10.0.0");
  expect(at.looks).toBe(0);
});

test("pins that come while the start's look is running are due at the first wake past the moment", async () => {
  const { cli, at, made, fetched, sent } = sleeper();
  const held = Promise.withResolvers<void>();
  at.look = held.promise;
  const start = cli.check();
  while (!at.looks) await Bun.sleep(1);
  await cli.setPins(pinsFor(made, "10.0.0"));
  held.resolve();
  await start;
  at.now += 5 * 60_000;
  await sent("10.0.0");
  expect(fetched).toEqual([]);

  at.now += 8 * 3600_000;
  await sent("10.0.0");
  expect(fetched).toHaveLength(1);
});

test("a newer pin that comes while a look is past its CLI is fetched right after that look, not at the next timed one", async () => {
  const made = tarball("antigravity", "10.0.0");
  const [past, held] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const { cli, fetched } = copies({
    bytes: made.bytes,
    sha256: made.sha256,
    own: async (name) => {
      if (name === "devin") {
        past.resolve();
        await held.promise;
      }
      return null;
    },
  });
  await cli.setPins(pinsFor(made, "10.0.0"));
  const first = cli.check();
  await past.promise;
  await cli.setPins(pinsFor(made, "10.0.1"));
  held.resolve();
  await first;
  await (cli as unknown as { running: Promise<void> | null }).running;
  expect(fetched).toHaveLength(2);
  expect(pickedCli("agy")).toContain("antigravity-10.0.1");
});

test("a newer pin doesn't wait out the failed download of the one before it", async () => {
  const { at, fetched, sent } = sleeper();
  await sent("10.0.0");
  at.online = false;
  at.now += 8 * 3600_000;
  await sent("10.0.0");
  expect(fetched).toHaveLength(1);
  at.online = true;
  at.now += 1;
  await sent("10.0.1");
  expect(fetched).toHaveLength(1);
  at.now += 25 * 60_000;
  await sent("10.0.1");
  expect(fetched).toHaveLength(2);
  expect(pickedCli("agy")).toContain("antigravity-10.0.1");
});

test("a newer pin that comes while a turn downloads the one before it is fetched right after, whether that lands or fails", async () => {
  const made = tarball("antigravity", "9.9.9");
  for (const end of ["lands", "fails"]) {
    const [began, held] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    let wait = 60 * 60_000;
    let calls = 0;
    const { cli, told } = copies({
      pins: pinsFor(made),
      jitterMs: () => wait,
      fetch: (async () => {
        if (++calls === 2) {
          began.resolve();
          await held.promise;
        }
        return new Response(made.bytes);
      }) as unknown as typeof fetch,
    });
    await cli.check();
    // Its background fetch waits for its moment; a turn starts it now, and runs 9.9.9 meanwhile.
    await cli.setPins(pinsFor(made, "10.0.0"));
    await cli.ensure("antigravity");
    await began.promise;
    expect(pickedCli("agy")).toContain("antigravity-9.9.9");
    wait = 0;
    await cli.setPins(pinsFor(made, "10.0.1"));
    if (end === "lands") held.resolve();
    else held.reject(new TypeError("offline"));
    await (cli as unknown as { running: Promise<void> | null }).running;
    const versions = told.filter(([, s]) => s.state === "fetching").map(([, s]) => s.version);
    expect([...new Set(versions)]).toEqual(["9.9.9", "10.0.0", "10.0.1"]);
    expect(calls).toBe(3);
    expect(pickedCli("agy")).toContain("antigravity-10.0.1");
    setCliPick("agy", undefined);
  }
});

test("of two lists that come at once, the last one stays, also for the next start", async () => {
  const made = tarball("antigravity", "9.9.9");
  const { cli, home } = copies({ bytes: made.bytes, sha256: made.sha256 });
  await Promise.all([
    cli.setPins(pinsFor(made, "10.0.0"), ["antigravity"]),
    cli.setPins(pinsFor(made, "10.0.1"), ["antigravity"]),
  ]);
  expect(cli.file("antigravity")).toContain("antigravity-10.0.1");
  const kept = JSON.parse(readFileSync(path.join(home, "cli-pins.json"), "utf8")) as CliPins;
  expect(kept.antigravity.version).toBe("10.0.1");
  await (cli as unknown as { running: Promise<void> | null }).running;
});

test("a timer that fires a millisecond before its time by the clock still fetches", async () => {
  const { cli, at, made, fetched } = sleeper();
  const timers = spyOn(globalThis, "setTimeout");
  try {
    await cli.setPins(pinsFor(made, "10.0.0"));
    const [look, wait] = timers.mock.calls.find(([, ms]) => (ms ?? 0) >= 25 * 60_000) as [() => void, number];
    await (cli as unknown as { running: Promise<void> | null }).running;
    expect(fetched).toEqual([]);
    at.now += wait - 1;
    look();
  } finally {
    timers.mockRestore();
  }
  await (cli as unknown as { running: Promise<void> | null }).running;
  expect(fetched).toHaveLength(1);
});

test("a newer pin at each wake doesn't put off a computer that slept past its moment; an awake one waits anew", async () => {
  const { at, fetched, sent } = sleeper();
  await sent("10.0.0");
  at.now += 8 * 3600_000;
  await sent("10.0.1");
  expect(fetched).toHaveLength(1);

  await sent("10.0.2");
  expect(fetched).toHaveLength(1);
});

test("a fetch that failed before a computer slept is tried again as it wakes", async () => {
  const { at, fetched, sent } = sleeper();
  await sent("10.0.0");
  at.online = false;
  at.now += 8 * 3600_000;
  await sent("10.0.0");
  expect(fetched).toHaveLength(1);
  at.online = true;
  at.now += RETRY_MS / 2;
  await sent("10.0.0");
  expect(fetched).toHaveLength(1);
  at.now += 8 * 3600_000;
  await sent("10.0.0");
  expect(fetched).toHaveLength(2);
});

test("a turn's CLI never waits for the moment: it is fetched at once", async () => {
  const made = tarball("antigravity", "10.0.0");
  const { cli, fetched } = copies({ jitterMs: () => PIN_JITTER_MS - 1, bytes: made.bytes, sha256: made.sha256 });
  await cli.setPins(pinsFor(made, "10.0.0"));
  await cli.ensure("antigravity");
  expect(fetched).toHaveLength(1);
});

test("system mode: the image's copy is read by its version only for a release the server moved to", async () => {
  expect(systemCopy(null, "claude", "2.1.325", true)).toBeNull();
  expect(systemCopy("2.1.308 (Claude Code)", "claude", "2.1.325", false)).toEqual({
    file: "claude",
    version: "2.1.325",
  });
  expect(systemCopy("2.1.308 (Claude Code)", "claude", "2.1.325", true)).toEqual({
    file: "claude",
    version: "2.1.308 (Claude Code)",
  });

  const bin = tempDir("bin-");
  dirs.push(bin);
  // The image's copy, as the agents reach it.
  const image = (line: string) => async (c: PinCli, pinned: string, released: boolean) =>
    systemCopy(c === "antigravity" ? line : null, CLI_COMMAND[c], pinned, released);
  const made = tarball("antigravity", "9.9.9");

  // Older than the pin, not released: nothing fetched (the code's pins leave the image alone).
  const held = copies({ shared: { bin }, own: image("agy 1.0.0"), bytes: made.bytes, sha256: made.sha256 });
  await held.cli.check();
  expect(held.fetched).toEqual([]);

  // Older than a released pin: fetched, and the turns run the runner's copy.
  setCliPick("agy", undefined);
  const older = copies({ shared: { bin }, own: image("agy 1.0.0"), bytes: made.bytes, sha256: made.sha256 });
  await older.cli.setPins(pinsFor(made), ["antigravity"]);
  await older.cli.check();
  expect(older.fetched).toEqual(["https://downloads.example/antigravity.tar.gz"]);
  expect(pickedCli("agy")).toBe(older.cli.file("antigravity") as string);

  // Newer than a released pin: kept, never a downgrade.
  setCliPick("agy", undefined);
  const newer = copies({ shared: { bin }, own: image("agy 10.0.0"), bytes: made.bytes, sha256: made.sha256 });
  await newer.cli.setPins(pinsFor(made), ["antigravity"]);
  await newer.cli.check();
  expect(newer.fetched).toEqual([]);
  expect(pickedCli("agy")).toBeUndefined();
});

test("a pin older than the copy here is never taken; one whose copy never came is, so a hold stops the spread", async () => {
  const { cli, home, fetched } = copies();
  await cli.check();
  expect(fetched).toHaveLength(1);
  const running = cli.file("antigravity") as string;
  expect(running).toContain("antigravity-9.9.9");

  // A release held, CLI_RELEASES turned off, a workspace out of the canary, a code pin behind: all a lower pin.
  const lower = tarball("antigravity", "1.0.0");
  await cli.setPins(pinsFor(lower, "1.0.0"));
  await cli.check();
  expect(cli.file("antigravity")).toBe(running);
  expect(pickedCli("agy")).toBe(running);
  expect(fetched).toHaveLength(1);
  // A CLI with no copy here takes it: nothing ran at the higher pin.
  expect(cli.file("codex")).toContain("codex-1.0.0");
  const kept = JSON.parse(readFileSync(path.join(home, "cli-pins.json"), "utf8"));
  expect(kept.antigravity.version).toBe("9.9.9");
  expect(kept.codex.version).toBe("1.0.0");

  // Sent a higher pin whose copy didn't come yet, then a lower one again: the lower one, never fetched past it.
  const later = copies({ jitterMs: () => PIN_JITTER_MS - 1 });
  await later.cli.setPins(pinsFor(tarball("antigravity", "10.0.0"), "10.0.0"));
  await later.cli.setPins(pinsFor(lower, "1.0.0"));
  expect(later.cli.file("antigravity")).toContain("antigravity-1.0.0");
});

test("system mode: once released, a CLI is read by its image copy's version for good, across a restart", async () => {
  const bin = tempDir("bin-");
  dirs.push(bin);
  const image = async (c: PinCli, pinned: string, released: boolean) =>
    systemCopy(c === "antigravity" ? "agy 1.0.0" : null, CLI_COMMAND[c], pinned, released);
  const made = tarball("antigravity", "999.0.0");
  const first = copies({ shared: { bin }, own: image, bytes: made.bytes, sha256: made.sha256 });
  await first.cli.setPins(pinsFor(made, "999.0.0"), ["antigravity"]);
  await first.cli.check();
  const running = first.cli.file("antigravity") as string;
  expect(pickedCli("agy")).toBe(running);

  // The code's pin caught up with the release: no longer named released, the image's older copy still doesn't serve.
  await first.cli.setPins(pinsFor(made, "999.0.0"), []);
  await first.cli.check();
  expect(pickedCli("agy")).toBe(running);

  // A restart, before the server's list: the kept pins and released, so the runner's copy, not the image's.
  setCliPick("agy", undefined);
  const again = copies({ home: first.home, pins: undefined, shared: { bin }, own: image, bytes: made.bytes });
  await again.cli.check();
  expect(again.fetched).toEqual([]);
  expect(pickedCli("agy")).toBe(running);
  // Then the server's lower list (the code's pins): still the runner's copy.
  await again.cli.setPins(pinsFor(tarball("antigravity", "1.0.0"), "1.0.0"), []);
  await again.cli.check();
  expect(pickedCli("agy")).toBe(running);
  expect(again.fetched).toEqual([]);
});

test("system mode: the first turn after a release runs the image's copy while the release downloads", async () => {
  const bin = tempDir("bin-");
  dirs.push(bin);
  const image = async (c: PinCli, pinned: string, released: boolean) =>
    systemCopy(c === "antigravity" ? "agy 1.0.0" : null, CLI_COMMAND[c], pinned, released);
  const made = tarball("antigravity", "9.9.9");
  let land = () => {};
  const landed = new Promise<void>((done) => {
    land = done;
  });
  const urls: string[] = [];
  const { cli } = copies({
    shared: { bin },
    own: image,
    jitterMs: () => PIN_JITTER_MS - 1,
    fetch: (async (url: string) => {
      urls.push(url);
      await landed;
      return new Response(made.bytes);
    }) as unknown as typeof fetch,
    bytes: made.bytes,
    sha256: made.sha256,
  });
  await cli.setPins(pinsFor(made), ["antigravity"]);
  await cli.ensure("antigravity");
  expect(pickedCli("agy")).toBeUndefined();
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((done) => setTimeout(done, 10));
  };
  // The download goes on in the background, past the jitter; the turn didn't wait for it.
  await until(() => urls.length > 0);
  expect(urls).toHaveLength(1);
  expect(pickedCli("agy")).toBeUndefined();
  land();
  await until(() => pickedCli("agy") !== undefined);
  expect(pickedCli("agy")).toBe(cli.file("antigravity") as string);
});

test("a pin moved past the runner's copy: a turn runs that copy while the new one downloads, never waiting", async () => {
  const older = tarball("antigravity", "9.9.9");
  const newer = tarball("antigravity", "10.0.0");
  let land = () => {};
  const landed = new Promise<void>((done) => {
    land = done;
  });
  const urls: string[] = [];
  const { cli } = copies({
    jitterMs: () => PIN_JITTER_MS - 1,
    fetch: (async (url: string) => {
      urls.push(url);
      if (urls.length > 1) await landed;
      return new Response(urls.length > 1 ? newer.bytes : older.bytes);
    }) as unknown as typeof fetch,
    bytes: older.bytes,
    sha256: older.sha256,
  });
  await cli.check();
  const running = cli.file("antigravity") as string;
  expect(pickedCli("agy")).toBe(running);

  await cli.setPins(pinsFor(newer, "10.0.0"));
  await cli.ensure("antigravity");
  expect(pickedCli("agy")).toBe(running);
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((done) => setTimeout(done, 10));
  };
  await until(() => urls.length > 1);
  expect(urls).toHaveLength(2);
  land();
  await until(() => pickedCli("agy") !== running);
  expect(pickedCli("agy")).toBe(cli.file("antigravity") as string);
  expect(pickedCli("agy")).toContain("antigravity-10.0.0");
});

test("a pin moved back while a newer copy downloads never goes below the copy that ran, across a restart", async () => {
  const older = tarball("antigravity", "9.9.9");
  const newer = tarball("antigravity", "10.0.0");
  let land = () => {};
  const landed = new Promise<void>((done) => {
    land = done;
  });
  const urls: string[] = [];
  const first = copies({
    jitterMs: () => PIN_JITTER_MS - 1,
    fetch: (async (url: string) => {
      urls.push(url);
      if (urls.length > 1) await landed;
      return new Response(urls.length > 1 ? newer.bytes : older.bytes);
    }) as unknown as typeof fetch,
    bytes: older.bytes,
    sha256: older.sha256,
  });
  await first.cli.check();
  const running = first.cli.file("antigravity") as string;
  await first.cli.setPins(pinsFor(newer, "10.0.0"));
  await first.cli.ensure("antigravity");
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((done) => setTimeout(done, 10));
  };
  await until(() => urls.length > 1);

  // Back to the code's 1.0.0 before 10.0.0 landed: 9.9.9 stays, and the late 10.0.0 doesn't take over.
  await first.cli.setPins(pinsFor(tarball("antigravity", "1.0.0"), "1.0.0"));
  expect(first.cli.file("antigravity")).toBe(running);
  land();
  await new Promise((done) => setTimeout(done, 50));
  await first.cli.check();
  expect(pickedCli("agy")).toBe(running);
  expect(urls).toHaveLength(2);

  // A restart while 10.0.0 is the kept pin and the vendor can't be reached: the turn runs 9.9.9.
  rmSync(path.join(first.home, "clis", "antigravity-10.0.0"), { recursive: true, force: true });
  await first.cli.setPins(pinsFor(newer, "10.0.0"));
  setCliPick("agy", undefined);
  const again = copies({
    home: first.home,
    pins: undefined,
    fetch: (async () => {
      throw Object.assign(new Error("offline"), { code: "ENOTFOUND" });
    }) as unknown as typeof fetch,
  });
  await again.cli.ensure("antigravity");
  expect(pickedCli("agy")).toBe(running);
  await again.cli.setPins(pinsFor(tarball("antigravity", "1.0.0"), "1.0.0"));
  expect(again.cli.file("antigravity")).toBe(running);
});

test("system mode: a later release runs the runner's earlier copy while it downloads, not the image's", async () => {
  const bin = tempDir("bin-");
  dirs.push(bin);
  // The image's own command at the bin path: the runner's link never replaces it.
  writeFileSync(path.join(bin, "agy"), "#!/bin/sh\necho agy 1.0.0\n", { mode: 0o755 });
  const image = async (c: PinCli, pinned: string, released: boolean) =>
    systemCopy(c === "antigravity" ? "agy 1.0.0" : null, CLI_COMMAND[c], pinned, released);
  const older = tarball("antigravity", "9.9.9");
  const newer = tarball("antigravity", "10.0.0");
  let calls = 0;
  const { cli } = copies({
    shared: { bin },
    own: image,
    jitterMs: () => PIN_JITTER_MS - 1,
    fetch: (async () => {
      calls++;
      if (calls > 1) await new Promise(() => {});
      return new Response(older.bytes);
    }) as unknown as typeof fetch,
    bytes: older.bytes,
    sha256: older.sha256,
  });
  await cli.setPins(pinsFor(older), ["antigravity"]);
  await cli.ensure("antigravity");
  const running = cli.file("antigravity") as string;
  for (let i = 0; i < 200 && pickedCli("agy") !== running; i++) await new Promise((done) => setTimeout(done, 10));
  expect(pickedCli("agy")).toBe(running);

  await cli.setPins(pinsFor(newer, "10.0.0"), ["antigravity"]);
  await cli.ensure("antigravity");
  expect(pickedCli("agy")).toBe(running);
});

test("a background fetch that failed waits RETRY_MS before a turn starts another; Try again doesn't", async () => {
  const older = tarball("antigravity", "9.9.9");
  let now = 1_000_000;
  let calls = 0;
  const { cli, told } = copies({
    now: () => now,
    jitterMs: () => PIN_JITTER_MS - 1,
    fetch: (async () => {
      calls++;
      return calls === 1 ? new Response(older.bytes) : new Response("not the build");
    }) as unknown as typeof fetch,
    bytes: older.bytes,
    sha256: older.sha256,
  });
  await cli.check();
  const running = cli.file("antigravity") as string;
  await cli.setPins(pinsFor(tarball("antigravity", "10.0.0"), "10.0.0"));
  /** Until `n` fetches failed: one still under way is what the next ask would wait on. */
  const failures = async (n: number) => {
    const count = () => told.filter(([, s]) => s.state === "failed").length;
    for (let i = 0; i < 500 && count() < n; i++) await new Promise((done) => setTimeout(done, 10));
    expect(count()).toBe(n);
  };

  await cli.ensure("antigravity");
  await failures(1);
  expect(calls).toBe(2);
  await cli.ensure("antigravity");
  await new Promise((done) => setTimeout(done, 50));
  expect(calls).toBe(2);
  expect(pickedCli("agy")).toBe(running);
  now += RETRY_MS;
  await cli.ensure("antigravity");
  await failures(2);
  expect(calls).toBe(3);
  cli.retry("antigravity");
  await failures(3);
  expect(calls).toBe(4);
  expect(pickedCli("agy")).toBe(running);
});

test("a pin moved back during a first download: the copy that runs is kept with its own pin, and no turn goes below it", async () => {
  const newer = tarball("antigravity", "10.0.0");
  let land = () => {};
  const landed = new Promise<void>((done) => {
    land = done;
  });
  const urls: string[] = [];
  const { cli, home } = copies({
    wanted: [],
    pins: pinsFor(newer, "10.0.0"),
    fetch: (async (url: string) => {
      urls.push(url);
      await landed;
      return new Response(newer.bytes);
    }) as unknown as typeof fetch,
    bytes: newer.bytes,
    sha256: newer.sha256,
  });
  const turn = cli.ensure("antigravity");
  for (let i = 0; i < 200 && urls.length === 0; i++) await new Promise((done) => setTimeout(done, 10));
  await cli.setPins(pinsFor(tarball("antigravity", "1.0.0"), "1.0.0"));
  land();
  await turn;
  const running = pickedCli("agy") as string;
  expect(running).toContain("antigravity-10.0.0");
  const ran = JSON.parse(readFileSync(path.join(home, "cli-ran.json"), "utf8"));
  expect(ran.antigravity.version).toBe("10.0.0");

  await cli.ensure("antigravity");
  await cli.check();
  expect(pickedCli("agy")).toBe(running);
  expect(urls).toHaveLength(1);
  expect(JSON.parse(readFileSync(path.join(home, "cli-pins.json"), "utf8")).antigravity.version).toBe("10.0.0");
});

test("after a restart, the copy that last ran isn't run over the person's own when theirs is newer", async () => {
  const v8 = tarball("antigravity", "8.0.0");
  const first = copies({ bytes: v8.bytes, sha256: v8.sha256, pins: pinsFor(v8, "8.0.0") });
  await first.cli.check();
  const ranCopy = first.cli.file("antigravity") as string;
  expect(pickedCli("agy")).toBe(ranCopy);

  const restart = (own: string) => {
    setCliPick("agy", undefined);
    return copies({
      home: first.home,
      pins: pinsFor(tarball("antigravity", "10.0.0"), "10.0.0"),
      own: async (c: PinCli) => (c === "antigravity" ? { file: "/usr/local/bin/agy", version: own } : null),
      fetch: (async () => {
        throw Object.assign(new Error("offline"), { code: "ENOTFOUND" });
      }) as unknown as typeof fetch,
    });
  };
  // Theirs is 9.9.9: it ran after 8.0.0, so the turn runs theirs, not the older runner copy.
  await restart("agy 9.9.9").cli.ensure("antigravity");
  expect(pickedCli("agy")).toBeUndefined();
  // Theirs is older than the copy that last ran: that copy runs while 10.0.0 downloads.
  await restart("agy 7.0.0").cli.ensure("antigravity");
  expect(pickedCli("agy")).toBe(ranCopy);
});

test("a pin with no build for this system never replaces one with it, across a restart", async () => {
  const { cli, home } = copies();
  await cli.check();
  const running = cli.file("antigravity") as string;
  const other = tarball("antigravity", "10.0.0");
  const next = pinsFor(other, "10.0.0");
  const build = next.antigravity.builds["linux-x64"];
  next.antigravity = { version: "10.0.0", builds: { "darwin-arm64": build } };
  await cli.setPins(next);
  expect(cli.file("antigravity")).toBe(running);
  expect(cli.file("codex")).toContain("codex-10.0.0");

  const again = copies({ home, pins: undefined });
  expect(again.cli.file("antigravity")).toBe(running);
});

/**
 * A system-mode computer whose image has Codex and the Antigravity CLI at 998.0.0, and an agent's worker there: a
 * process of its own, with the agents' PATH and none of root's memory, asked again and again while it lives.
 */
function systemComputer(starts: (file: string) => Promise<boolean> = async () => true, version = "998.0.0") {
  const root = tempDir("system-");
  dirs.push(root);
  const [image, dir, profile] = [path.join(root, "bin"), path.join(root, "agent-clis"), path.join(root, "clis.sh")];
  mkdirSync(image);
  for (const command of ["codex", "agy"])
    writeFileSync(path.join(image, command), `#!/bin/sh\necho 'image ${version}'\n`, { mode: 0o755 });
  const served = new Map<string, Buffer>();
  const release = (version: string): CliPins => {
    const made = tarball("antigravity", version);
    const pins = pinsFor(made, version);
    for (const cli of ["codex", "antigravity"] as const) {
      const build = pins[cli].builds["linux-x64"];
      if (!build) continue;
      build.url = `https://downloads.example/${cli}-${version}.tar.gz`;
      served.set(build.url, made.bytes);
    }
    return pins;
  };
  const over: Partial<CliCopiesOptions> = {
    shared: { bin: image, agents: { dir, profile, starts, own: (command) => agentsFile(command, [image]) } },
    own: async (c, pinned, released) =>
      systemCopy(agentsFile(CLI_COMMAND[c], [image]) && `image ${version}`, CLI_COMMAND[c], pinned, released),
    fetch: (async (url: string) => new Response(served.get(url))) as unknown as typeof fetch,
  };
  const worker = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { execFileSync } from "node:child_process";
       import { cachedCodexVersion, cliSpawn } from ${JSON.stringify(path.resolve(import.meta.dir, "../../runner/executors.ts"))};
       const codexVersion = cachedCodexVersion();
       for await (const command of console) {
         const said = command === "codex" ? await codexVersion() : "";
         const { file, args } = cliSpawn([command.replace("a task's ", "")], ["--version"]);
         console.log(JSON.stringify({ said, ran: execFileSync(file, args, { encoding: "utf8" }).trim() }));
       }`,
    ],
    { env: { PATH: `${dir}:${image}:/usr/bin:/bin`, HOME: root }, stdin: "pipe", stdout: "pipe", stderr: "inherit" },
  );
  const lines = worker.stdout.pipeThrough(new TextDecoderStream()).getReader();
  /**
   * The version the worker starts `command` at; for Codex, the one it says it runs is the same. A task or a route
   * starts Codex without asking its version first, as a turn does.
   */
  const runs = async (command: "codex" | "agy" | "a task's codex") => {
    worker.stdin.write(`${command}\n`);
    worker.stdin.flush();
    const { said, ran } = JSON.parse((await lines.read()).value ?? "") as { said: string; ran: string };
    if (command === "codex") expect(said).toBe(ran);
    return ran.split(" ").at(-1);
  };
  return { ...copies(over), over, release, served, runs, dir, image, profile, stop: () => worker.kill() };
}

test.skipIf(process.platform === "win32")(
  "system mode: the agents' workers run the runner's copy of the CLIs the server names, one at a time and back",
  async () => {
    const { cli, release, runs, dir, image, profile, changes, home, over, stop } = systemComputer();
    try {
      // Released to every computer, named for no agent (or an older server): root has its copies, the agents the image's.
      const first = release("999.0.0");
      await cli.setPins(first, ["codex", "antigravity"]);
      await cli.check();
      expect(pickedCli("codex")).toContain("codex-999.0.0");
      expect(pickedCli("agy")).toContain("antigravity-999.0.0");
      expect(await runs("codex")).toBe("998.0.0");
      expect(await runs("agy")).toBe("998.0.0");
      expect(existsSync(dir)).toBe(false);

      // One named: that one moves, in a worker already running, and the computer's list is read again.
      const looks = changes.length;
      await cli.setPins(first, ["codex", "antigravity"], { codex: "999.0.0" });
      expect(changes.length).toBe(looks + 1);
      expect(await runs("a task's codex")).toBe("999.0.0");
      expect(await runs("codex")).toBe("999.0.0");
      expect(await runs("agy")).toBe("998.0.0");
      expect(readdirSync(dir)).toEqual(["codex"]);
      // Typed in an agent's login shell, whose /etc/profile sets the PATH anew, too; in nobody else's.
      const typed = (user: string) =>
        execFileSync("/bin/sh", ["-c", `. ${profile}; codex --version`], {
          encoding: "utf8",
          env: { USER: user, PATH: `${image}:/usr/bin:/bin` },
        }).trim();
      expect(typed("ag-0193aaaa")).toBe("antigravity 999.0.0");
      expect(typed("someone")).toBe("image 998.0.0");

      // Its next release: the copy before it until the new one is here.
      const next = release("999.1.0");
      await cli.setPins(next, ["codex", "antigravity"], { codex: "999.1.0" });
      await cli.check();
      await cli.check();
      expect(await runs("codex")).toBe("999.1.0");
      expect(await runs("agy")).toBe("998.0.0");

      // That one held: the release before it, still on the disk, though root keeps the newer.
      await cli.setPins(first, ["codex", "antigravity"], { codex: "999.0.0" });
      expect(await runs("codex")).toBe("999.0.0");
      expect(pickedCli("codex")).toContain("codex-999.1.0");

      // The runner starts again: nothing moves before the server's list, nor with the same one.
      for (const command of Object.values(CLI_COMMAND)) setCliPick(command, undefined);
      const again = copies({ ...over, home, pins: undefined });
      await again.cli.check();
      expect(await runs("codex")).toBe("999.0.0");
      await again.cli.setPins(first, ["codex", "antigravity"], { codex: "999.0.0" });
      expect(await runs("codex")).toBe("999.0.0");

      // Named no more, or a server from before the list: the image's at once, for what root starts by the link too.
      await again.cli.setPins(first, ["codex", "antigravity"]);
      expect(await runs("a task's codex")).toBe("998.0.0");
      expect(await runs("codex")).toBe("998.0.0");
      expect(readlinkSync(path.join(dir, "codex"))).toBe(path.join(image, "codex"));
      // Settled: the next looks change nothing.
      const settled = again.changes.length;
      await again.cli.check();
      expect(again.changes).toHaveLength(settled);
      // Named again, it moves again.
      await again.cli.setPins(first, ["codex", "antigravity"], { codex: "999.0.0" });
      expect(await runs("codex")).toBe("999.0.0");
    } finally {
      stop();
    }
  },
);

test.skipIf(process.platform === "win32")(
  "system mode: a release held while no new link can be made still leaves the agents; their shells' file is repaired",
  async () => {
    const { cli, release, runs, dir, profile, stop } = systemComputer();
    try {
      const first = release("999.0.0");
      const next = release("999.1.0");
      await cli.setPins(first, ["codex"], { codex: "999.0.0" });
      await cli.check();
      await cli.setPins(next, ["codex"], { codex: "999.1.0" });
      await cli.check();
      await cli.check();
      expect(await runs("codex")).toBe("999.1.0");
      const text = readFileSync(profile, "utf8");
      writeFileSync(profile, "");
      await cli.check();
      expect(readFileSync(profile, "utf8")).toBe(text);

      // As on a full disk: a link can be taken away, and none made.
      mkdirSync(path.join(dir, `codex.${process.pid}.tmp`));
      await cli.setPins(first, ["codex"], { codex: "999.0.0" });
      expect(await runs("codex")).toBe("998.0.0");
    } finally {
      stop();
    }
  },
);

test.skipIf(process.platform === "win32")(
  "system mode: agents with no copy of the computer's to run turns on have the runner's, unnamed, and a hold brings them back",
  async () => {
    // One older than every turn needs, and one that isn't there at all.
    const old = systemComputer(undefined, "0.150.0");
    const none = systemComputer();
    rmSync(path.join(none.image, "codex"));
    try {
      for (const { over, home, release, runs } of [old, { ...none, over: { ...none.over, inUse: () => true } }]) {
        const computer = copies({ ...over, home }).cli;
        const first = release("999.0.0");
        await computer.setPins(first, ["codex", "antigravity"]);
        await computer.check();
        expect(await runs("codex")).toBe("999.0.0");
        const next = release("999.1.0");
        await computer.setPins(next, ["codex", "antigravity"]);
        await computer.check();
        await computer.check();
        expect(await runs("codex")).toBe("999.1.0");
        await computer.setPins(first, ["codex", "antigravity"]);
        expect(await runs("codex")).toBe("999.0.0");
        // The one before no longer on the disk: the one held, never none.
        await computer.setPins(next, ["codex", "antigravity"]);
        rmSync(path.join(home, "clis", "codex-999.0.0"), { recursive: true });
        await computer.setPins(first, ["codex", "antigravity"]);
        expect(await runs("codex")).toBe("999.1.0");
        for (const command of Object.values(CLI_COMMAND)) setCliPick(command, undefined);
      }
      // No floor for the Antigravity CLI: its agents stay on the image's.
      expect(await old.runs("agy")).toBe("0.150.0");
    } finally {
      old.stop();
      none.stop();
    }
  },
);

test.skipIf(process.platform === "win32")(
  "system mode: a copy an agent can't start, or one that is gone, leaves the agents on the computer's own",
  async () => {
    let ok = false;
    const asked: string[] = [];
    const { cli, release, runs, dir, logs, stop } = systemComputer(async (file) => {
      asked.push(file);
      return ok;
    });
    try {
      await cli.setPins(release("999.0.0"), ["codex"], { codex: "999.0.0" });
      await cli.check();
      const copy = cli.file("codex") as string;
      expect(pickedCli("codex")).toBe(copy);
      expect(new Set(asked)).toEqual(new Set([copy]));
      expect(await runs("codex")).toBe("998.0.0");
      expect(existsSync(path.join(dir, "codex"))).toBe(false);
      expect(logs).toContain(`codex: an agent can't start ${copy}: not theirs`);

      // Asked again at the next look; once theirs, never again.
      ok = true;
      await cli.check();
      expect(await runs("codex")).toBe("999.0.0");
      const times = asked.length;
      await cli.check();
      expect(asked).toHaveLength(times);

      rmSync(path.dirname(copy), { recursive: true });
      expect(await runs("codex")).toBe("998.0.0");
    } finally {
      stop();
    }
  },
);

test.skipIf(process.platform === "win32")(
  "a CLI named once: each later release goes from its vendor to every agent's worker by itself, and one hold takes it off them all",
  async () => {
    const token = "operator-test-token-".padEnd(48, "x");
    const t = await createTestServer({ env: { ALLOW_SIGNUP: "true", OPERATOR_API_TOKEN: token } });
    const server = listen(t);
    const { pubsub } = t.adapters;
    const operator = createOperatorApp(
      { db: t.db, config: t.config, version: "test", log: createLogger("error"), pubsub },
      token,
    );
    const computers = [systemComputer(), systemComputer()];
    const connections: RunnerConnection[] = [];
    const runners: ReturnType<typeof copies>["cli"][] = [];
    try {
      const owner = browser(t);
      await signUp(owner, "owner@example.com");
      const org = await seedOrg(owner);
      const api = (to: string, init?: Parameters<Browser>[1]) =>
        owner(`/api/app/organizations/${org.orgId}${to}`, init);
      for (const [i, { over, home }] of computers.entries()) {
        const paired = await pairComputer(t, api, { os: "linux", arch: "x64", hostname: `box-${i}`, version: "0.1.0" });
        const { cli } = copies({ ...over, home, pins: undefined });
        runners.push(cli);
        const connection = new RunnerConnection({
          url: connectUrl(`http://127.0.0.1:${server.port}`),
          token: paired.token,
          info: {
            version: "0.1.0",
            protocol: MACHINE_PROTOCOL_VERSION,
            os: "linux",
            arch: "x64",
            hostname: `box-${i}`,
            workspace: home,
            exec: true,
          },
          context: { workspaceReal: home, exec: true, token: paired.token },
          onPins: (pins, released, agentClis) => void cli.setPins(pins, released, agentClis),
        });
        connections.push(connection);
        void connection.run();
      }

      // Codex's vendor (the others' sites are down), and the job that reads it each hour.
      let hour = 0;
      const vendorAt = async (version: string) => {
        const made = tarball("bin/codex", version);
        const url = `https://github.com/openai/codex/releases/download/rust-v${version}/`;
        const systems = ["apple-darwin", "unknown-linux-musl", "pc-windows-msvc"];
        const assets = ["aarch64", "x86_64"].flatMap((cpu) =>
          systems.map((system) => {
            const name = `codex-package-${cpu}-${system}.tar.gz`;
            for (const { served } of computers) served.set(url + name, made.bytes);
            return { name, browser_download_url: url + name, digest: `sha256:${made.sha256}` };
          }),
        );
        const now = Date.now() + ++hour * 3600_000;
        const out = await checkCliReleases({
          db: t.db,
          pubsub,
          settings: { on: true, channel: "stable" },
          now: () => now,
          fetch: (async (asked: string) =>
            String(asked).includes("/openai/codex/releases/latest")
              ? Response.json({ tag_name: `rust-v${version}`, assets })
              : new Response("down", { status: 503 })) as unknown as typeof fetch,
        });
        expect(out.fleet).toEqual([`codex ${version}`]);
      };
      const person = async (version: string, state: "fleet" | "held") => {
        const res = await operator.request(`/api/operator/v1/clis/releases/codex/${version}/state`, {
          method: "PUT",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ state }),
        });
        expect(res.status).toBe(200);
      };
      /**
       * What both computers' workers, alive since the start, come to start. A release that comes while a computer's look
       * at its CLIs is ending waits for the next one, which the daemon's timer makes: made here at each try.
       */
      const agentsRun = async (version: string) => {
        const ran = (as: "codex" | "a task's codex") => Promise.all(computers.map(({ runs }) => runs(as)));
        for (let i = 0; i < 100 && (await ran("a task's codex")).some((v) => v !== version); i++) {
          await Bun.sleep(50);
          for (const cli of runners) void cli.check();
        }
        expect(await ran("codex")).toEqual([version, version]);
      };
      const copied = (version: string) =>
        computers.every(({ home }) => existsSync(path.join(home, "clis", `codex-${version}`, "bin", "codex")));

      // Every computer has it, but nobody named the CLI: the agents stay on the image's.
      await vendorAt("999.0.0");
      for (let i = 0; i < 100 && !copied("999.0.0"); i++) await Bun.sleep(50);
      expect(copied("999.0.0")).toBe(true);
      await agentsRun("998.0.0");
      await person("999.0.0", "fleet");
      await agentsRun("999.0.0");

      // From here on nobody names anything.
      await vendorAt("999.1.0");
      await agentsRun("999.1.0");
      await vendorAt("999.2.0");
      await agentsRun("999.2.0");

      // One that fails: a single hold, and both are on the one before. Its fix comes by itself again.
      await person("999.2.0", "held");
      await agentsRun("999.1.0");
      await vendorAt("999.3.0");
      await agentsRun("999.3.0");
    } finally {
      for (const c of connections) c.stop();
      for (const { stop } of computers) stop();
      await Promise.race([server.stop(true), Bun.sleep(500)]);
      await t.close();
    }
  },
  60_000,
);
