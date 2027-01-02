/**
 * Criteria 6 and 11 of `.claude/skills/verify-external-agent`: the repository's checks and the tests external agents touch, three
 * at a time, each with its log. `--types` adds the whole typecheck, which needs more than 4 GB of memory; without it the
 * receipt says it wasn't run.
 *
 *   HERMES_BIN=<hermes checkout>/.venv/bin/hermes bun scripts/external-agent/checks.ts --out <dir> [--types]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { criterion } from "./receipts";
import { runtimeNames } from "./runtime-names";

const at = process.argv.indexOf("--out");
const out = resolve(at < 0 ? "external-agent-out" : (process.argv[at + 1] ?? ""));
const root = join(import.meta.dir, "../..");
const python = join(dirname(process.env.HERMES_BIN ?? ""), "python");

const engine = [
  "agents-answer-once",
  "agents-dm-reads",
  "agents-pause",
  "ai-status",
  "audience",
  "call-who",
  "calls",
  "cancel",
  "external-agents",
  "recovery",
  "router",
  "run-reasons",
  "run-state",
  "runs",
  "setup-checklist",
  "steer-now",
  "steer-triage",
  "stop-attribution",
  "voice",
  "voice-ai",
  "workspace-reset",
].map((name) => `packages/engine/test/${name}.test.ts`);
const server = [
  "ai-sharing-gate",
  "api",
  "app",
  "calls",
  "external-agent-contract",
  "external-agents",
  "i18n",
  "lodi-parity",
  "mcp-parity",
  "voice-bridge",
  "voice-own-ai",
].map((name) => `apps/server/test/${name}.test.ts`);

const steps: [string, string[]][] = [
  ["lint", ["bun", "run", "lint"]],
  ["boundaries", ["bun", "run", "check:boundaries"]],
  ["licenses", ["bun", "run", "check:licenses"]],
  ["migrations", ["bun", "run", "check:migrations"]],
  [
    "migrations-match-the-schema",
    [
      "bash",
      "-c",
      'bun run db:generate ci-drift-check < /dev/null && test -z "$(git status --porcelain -- packages/db/migrations)"',
    ],
  ],
  ["ui-counters", ["bun", "scripts/ui-counters.ts", "--base", "origin/main"]],
  ["hermes-plugin", [python, "-m", "unittest", "discover", "-s", "tools/hermes-plugin/tests"]],
  ["test-i18n", ["bun", "test", "--parallel=2", "packages/i18n"]],
  [
    "test-web",
    [
      "bun",
      "test",
      "--parallel=1",
      ...["agent-sidebar", "chat-live", "provider-logos", "task-manager", "ui-corrections"].map(
        (name) => `./apps/web/test/${name}.test.tsx`,
      ),
    ],
  ],
  ["test-client-calls", ["bun", "test", "./packages/client/test/call-libs.test.ts"]],
  ["test-client-error-words", ["bun", "test", "./packages/client/test/error-words.test.ts"]],
  ["test-mobile", ["bun", "test", "./apps/mobile/test/features/agent-head.test.ts"]],
  ["test-db-schema", ["bun", "test", "./packages/db/test/schema.test.ts"]],
  ...[...engine, ...server].map((file): [string, string[]] => [
    `test-${file.split("/")[1]}-${file.split("/").at(-1)?.replace(".test.ts", "")}`,
    ["bun", "test", `./${file}`],
  ]),
];

const pass = await criterion(out, 6, "The repository's checks and the tests this touches pass", async (r) => {
  mkdirSync(join(out, "checks"), { recursive: true });
  const types = process.argv.includes("--types");
  if (!types) r.notRun("the whole typecheck (`bun run typecheck`): run with --types");
  const left = [...steps];
  const lane = async () => {
    for (let next = left.shift(); next; next = left.shift()) await step(...next);
  };
  const step = async (name: string, command: string[]) => {
    const started = Date.now();
    const run = Bun.spawn(command, {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      timeout: 600_000,
    });
    const [said, erred, code] = await Promise.all([
      new Response(run.stdout).text(),
      new Response(run.stderr).text(),
      run.exited,
    ]);
    writeFileSync(r.evidence(`checks/${name}.log`), `$ ${command.join(" ")}\n${said}${erred}\nexit ${code}\n`);
    r.check(name, code === 0, { exit: code, seconds: Math.round((Date.now() - started) / 1000) });
  };
  await Promise.all([lane(), lane(), lane()]);
  // Last and alone: it takes all the memory there is.
  if (types) await step("typecheck", ["bun", "run", "typecheck"]);
});
const contract = await criterion(out, 11, "The contract is any program's: a made-up adapter keeps it", async (r) => {
  const run = async (name: string, command: string[]) => {
    const { stdout, stderr, exitCode } = Bun.spawnSync(command, { cwd: root });
    writeFileSync(r.evidence(`checks/${name}.log`), `$ ${command.join(" ")}\n${stdout}${stderr}\nexit ${exitCode}\n`);
    return { code: exitCode, said: stdout.toString() };
  };
  const test = await run("contract", ["bun", "test", "./apps/server/test/external-agent-contract.test.ts"]);
  r.check("the made-up adapter's tests pass", test.code === 0, test.code);
  const core = await run("contract-core", ["git", "diff", "-U0", "origin/main", "--", "apps", "packages"]);
  const named = core.said.split("\n").filter((line) => /^\+(?!\+\+)/.test(line) && runtimeNames.test(line));
  r.check(
    "nothing that this adds under apps and packages names a runtime",
    core.code === 0 && named.length === 0,
    named,
  );
});
process.exit(pass && contract ? 0 : 1);
