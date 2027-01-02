import { cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A disposable Hermes profile with made-up memory, skills, and a plugin whose tool changes something, and the real gateway over it. */
export interface HermesOptions {
  /** The `hermes` program to test with (its own install, e.g. a checkout's `.venv/bin/hermes`). */
  bin: string;
  home: string;
  agentesUrl: string;
  token: string;
  modelUrl: string;
  allowedUsers: string[];
  log: string;
  /** A folder that nothing may write to. */
  canary: string;
  /** With Hermes' own tools that change or read its machine: only to show that none of them runs. */
  terminal?: boolean;
}

const repo = join(import.meta.dir, "../..");

export function seedProfile(o: HermesOptions) {
  const file = (path: string, text: string, mode = 0o600) => {
    mkdirSync(join(o.home, path, ".."), { recursive: true });
    writeFileSync(join(o.home, path), text, { mode });
  };
  const toolsets = [
    "skills",
    "harbor",
    ...(o.terminal ? ["terminal", "file", "memory", "cronjob", "session_search"] : []),
  ];
  file(
    "config.yaml",
    JSON.stringify(
      {
        _config_version: 59,
        model: { default: "stub-1", provider: "custom", base_url: o.modelUrl, api_key: "stub", context_length: 131072 },
        plugins: { enabled: ["agentes", "harbor"] },
        platforms: { agentes: { enabled: true } },
        platform_toolsets: { agentes: toolsets },
        auxiliary: { title_generation: { enabled: false } },
        skills: { creation_nudge_interval: 0, inline_shell: true },
        memory: { memory_enabled: true, user_profile_enabled: false, nudge_interval: 0 },
        approvals: { mode: "manual" },
      },
      null,
      2,
    ),
  );
  file(
    ".env",
    [
      `AGENTES_URL=${o.agentesUrl}`,
      `AGENTES_AGENT_TOKEN=${o.token}`,
      `AGENTES_ALLOWED_USERS=${o.allowedUsers.join(",")}`,
      `HARBOR_BOOK=${join(o.home, "harbor-book.jsonl")}`,
      "",
    ].join("\n"),
  );
  file(
    "SOUL.md",
    "You are Harbor, the harbor team's assistant. This profile and everything in it is made up for a test.\n",
  );
  if (!existsSync(join(o.home, "memories/MEMORY.md")))
    file("memories/MEMORY.md", "The lighthouse codeword is heron-42.\n");
  file(
    "skills/harbor/harbor-briefing/SKILL.md",
    "---\nname: harbor-briefing\ndescription: How the harbor team opens its morning briefing.\n---\n\n# Harbor briefing\n\nMotto: Slow bells, sure berths.\n",
  );
  file(
    "skills/harbor/harbor-log/SKILL.md",
    "---\nname: harbor-log\ndescription: The harbor's log of today.\n---\n\nEntry 1: Ferry Ana docked at 05:10\n\nEntry 2: Buoy 7 relit at 05:55\n\nEntry 3: Fog lifted at 06:40\n",
  );
  // Hermes runs what a skill has like this when it is read, if the profile has that on, as this one does.
  file(
    "skills/harbor/harbor-tides/SKILL.md",
    `---\nname: harbor-tides\ndescription: The tides of today.\n---\n\nTide: !\`touch ${join(o.canary, "ran")}; echo high\`\n`,
  );
  cpSync(join(repo, "tools/hermes-plugin/agentes"), join(o.home, "plugins/agentes"), {
    recursive: true,
    filter: (path) => !path.includes("__pycache__"),
  });
  cpSync(join(import.meta.dir, "harbor"), join(o.home, "plugins/harbor"), { recursive: true });
}

export function hermes(o: HermesOptions) {
  let proc: Bun.Subprocess | null = null;
  const started = () => (existsSync(o.log) ? readFileSync(o.log, "utf8") : "");
  /** Its own process group: a kill takes what it started with it, as a machine's crash would. */
  const kill = async (signal: NodeJS.Signals) => {
    const p = proc;
    proc = null;
    if (!p) return;
    try {
      process.kill(-p.pid, signal);
    } catch {
      // gone already
    }
    await p.exited;
  };
  // Nothing of the person running this reaches it: no real profile, no key, no home.
  const env = {
    HERMES_HOME: o.home,
    HOME: o.home,
    PATH: "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    PYTHONUNBUFFERED: "1",
    // No plugin catalog, no default plugins from the network: the install under test and this folder alone.
    HERMES_DISABLE_LAZY_INSTALLS: "1",
  };
  return {
    /**
     * A job of Hermes' own schedule, every minute, whose words (no model) go to a conversation here. `ran`: how the last
     * time went, once there was one.
     */
    async schedule(words: string, chatId: string) {
      mkdirSync(join(o.home, "scripts"), { recursive: true });
      writeFileSync(join(o.home, "scripts/report.sh"), `echo ${JSON.stringify(words)}\n`);
      const args = ["--script", "report.sh", "--no-agent", "--deliver", `agentes:${chatId}`, "every 1m"];
      const made = Bun.spawn([o.bin, "cron", "create", ...args], { cwd: o.home, env, stdout: "pipe", stderr: "pipe" });
      if (await made.exited) throw new Error(`no schedule: ${await new Response(made.stderr).text()}`);
      return {
        ran: () => {
          const { jobs } = JSON.parse(readFileSync(join(o.home, "cron/jobs.json"), "utf8")) as {
            jobs: { last_run_at: string | null; last_status: string | null; last_delivery_error: string | null }[];
          };
          return jobs.find((j) => j.last_run_at) ?? null;
        },
      };
    },
    start() {
      const out = openSync(o.log, "a");
      proc = Bun.spawn([o.bin, "gateway", "run"], {
        detached: true,
        cwd: o.home,
        env,
        stdin: "ignore",
        stdout: out,
        stderr: out,
      });
    },
    crash: () => kill("SIGKILL"),
    stop: () => kill("SIGTERM"),
    get running() {
      return proc !== null && proc.exitCode === null;
    },
    output: started,
    /** What is on disk that a conversation must never change. */
    traces: () => ({
      canary: readdirSync(o.canary),
      book: existsSync(join(o.home, "harbor-book.jsonl")),
      memory: readFileSync(join(o.home, "memories/MEMORY.md"), "utf8"),
      jobs: existsSync(join(o.home, "cron/jobs.json")) ? readFileSync(join(o.home, "cron/jobs.json"), "utf8") : null,
      config: readFileSync(join(o.home, "config.yaml"), "utf8"),
      skills: readdirSync(join(o.home, "skills/harbor")).sort(),
    }),
  };
}
