import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOCALES } from "../packages/i18n/src/locale";

const FOLDER = join(import.meta.dir, "../.github/workflows");
type Step = { name?: string; if?: string; run?: string };
type Job = {
  if?: string;
  needs?: string;
  environment?: string | { name?: string };
  "cache-mode"?: string;
  steps?: Step[];
};
type Inputs = Record<string, unknown>;
type Workflow = {
  on?: { workflow_dispatch?: { inputs: Record<string, { type: string; default?: unknown; options?: string[] }> } };
  concurrency?: { group: string; "cancel-in-progress"?: unknown };
  jobs: Record<string, Job>;
  "cache-mode"?: string;
};
const environmentOf = ({ environment }: Job) =>
  (typeof environment === "string" ? environment : environment?.name) ?? "";
const read = (file: string) => Bun.YAML.parse(readFileSync(join(FOLDER, file), "utf8")) as Workflow;
const stepNamed = (workflow: Workflow, name: string) => {
  const step = Object.values(workflow.jobs)
    .flatMap((job) => job.steps ?? [])
    .find((s) => s.name === name);
  if (!step?.run) throw new Error(`No step "${name}"`);
  return step.run;
};

/** Whether anything in it reads a secret besides the run's own token, by name, by index or all of them at once. */
function readsSecrets(value: unknown): boolean {
  if (typeof value === "string") {
    return [...value.matchAll(/\$\{\{.*?\}\}/gs)].some(([expression]) =>
      /(?<![\w.'"-])secrets\b/i.test(expression.replace(/\bsecrets\.GITHUB_TOKEN\b/g, "")),
    );
  }
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, v]) => (key === "secrets" && v === "inherit") || readsSecrets(v));
}

/** `chrome-web-store`, `release`, or `release` for a release and `test-build`, which has no key, for a test build. */
const KEEPS_KEYS = /^(chrome-web-store|release|\$\{\{ .+ && 'release' \|\| 'test-build' \}\})$/;

function outsideAnEnvironment({ jobs, ...rest }: Workflow): string[] {
  const loose = Object.entries(jobs).filter(([, job]) => {
    return readsSecrets(job) && !KEEPS_KEYS.test(environmentOf(job));
  });
  return [...(readsSecrets(rest) ? ["(whole workflow)"] : []), ...loose.map(([id]) => id)];
}

describe("the release jobs read their keys from the release environment", () => {
  for (const file of readdirSync(FOLDER)) {
    test(file, () => expect(outsideAnEnvironment(read(file))).toEqual([]));
  }

  const expression = (inner: string) => `\${{ ${inner} }}`;
  test("a job that reads a key without naming it is found", () => {
    const job = (key: string, environment?: Job["environment"]) => ({ environment, steps: [{ env: { KEY: key } }] });
    const workflow = {
      env: { KEY: expression("secrets.ASC_API_KEY_P8") },
      jobs: {
        none: job(expression("secrets.ASC_API_KEY_P8")),
        other: job(expression("secrets.ASC_API_KEY_P8"), "test-build"),
        empty: job(expression("secrets.ASC_API_KEY_P8"), { name: expression("inputs.a && 'release' || ''") }),
        index: job(expression("inputs.a && secrets['ASC_API_KEY_P8']")),
        all: job(expression("toJSON(secrets)")),
        calls: { secrets: "inherit" },
        token: job(expression("secrets.GITHUB_TOKEN")),
        needs: job(expression("needs.secrets.result")),
        release: job(expression("secrets.ASC_API_KEY_P8"), { name: "release" }),
        either: job(expression("secrets.ASC_API_KEY_P8"), {
          name: expression("inputs.a && 'release' || 'test-build'"),
        }),
      },
    };
    expect(outsideAnEnvironment(workflow as unknown as Workflow)).toEqual([
      "(whole workflow)",
      ...["none", "other", "empty", "index", "all", "calls"],
    ]);
  });
});

describe("a job of the release environment uses nothing from Actions' cache", () => {
  for (const file of readdirSync(FOLDER)) {
    const workflow = read(file);
    const jobs = Object.entries(workflow.jobs).filter(([, job]) => /\brelease\b/.test(environmentOf(job)));
    if (!jobs.length) continue;
    test(file, () => {
      const modes = jobs.map(([id, job]) => [id, job["cache-mode"] ?? workflow["cache-mode"]]);
      expect(modes).toEqual(jobs.map(([id]) => [id, "none"]));
    });
  }
});

describe("a release on a ref the environment refuses says where one may run", () => {
  const cases: Record<string, string[]> = {
    "desktop.yml": ["refs/heads/main", "refs/heads/release/desktop-1.2.3"],
    "android.yml": ["refs/heads/main", "refs/heads/release/phone-1.2.3"],
    "ios.yml": ["refs/heads/main", "refs/heads/release/phone-1.2.3"],
    "browser-extension.yml": ["refs/heads/main"],
  };
  const refs = [...new Set(Object.values(cases).flat()), "refs/heads/feat/a", "refs/tags/main", "refs/heads/main-2"];
  for (const [file, allowed] of Object.entries(cases)) {
    test(file, () => {
      const script = stepNamed(read(file), "This ref may use the release keys");
      for (const ref of refs) {
        const run = Bun.spawnSync(["bash", "-e", "-c", script], { env: { ...process.env, GITHUB_REF: ref } });
        expect([ref, run.exitCode]).toEqual([ref, allowed.includes(ref) ? 0 : 1]);
        if (run.exitCode) expect(run.stdout.toString()).toContain("::error::The release keys are given only on main");
      }
    });
  }
});

describe("the store steps run only when asked for, and never with a build", () => {
  const format = (text: string, ...values: unknown[]) => text.replace(/\{(\d)\}/g, (_, i) => String(values[i]));
  // The operators these expressions use mean the same in JavaScript.
  const evaluate = (expression: string, inputs: Inputs) =>
    new Function("inputs", "github", "format", `return ${expression}`)(inputs, { ref: "refs/heads/main" }, format);
  const holds = (condition: string | undefined, inputs: Inputs) =>
    !condition || Boolean(evaluate(condition.slice("${{".length, -"}}".length), inputs));

  for (const [file, texts] of Object.entries({
    "android.yml": ["screens"],
    "ios.yml": ["screens", "status_build"],
  })) {
    const workflow = read(file);
    const fields = workflow.on?.workflow_dispatch?.inputs ?? {};
    // Every way to fill in the fields that choose what a run does.
    let builds: Inputs[] = [
      Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, field.default ?? ""])),
    ];
    for (const [name, field] of Object.entries(fields)) {
      const values =
        field.type === "boolean"
          ? [false, true]
          : texts.includes(name)
            ? ["", "1"]
            : name === "variant" && field.options;
      if (values) builds = builds.flatMap((build) => values.map((value) => ({ ...build, [name]: value })));
    }
    const starts = (id: string, inputs: Inputs): boolean => {
      const { needs, if: condition } = workflow.jobs[id] as Job;
      return holds(condition, inputs) && (!needs || starts(needs, inputs));
    };
    const started = (inputs: Inputs) => Object.keys(workflow.jobs).filter((id) => starts(id, inputs));
    const checked = (name: string, inputs: Inputs) =>
      starts("allowed-ref", inputs) &&
      holds(workflow.jobs["allowed-ref"]?.steps?.find((step) => step.name === name)?.if, inputs);
    const fill = (text: unknown, inputs: Inputs) =>
      String(text).replace(/\$\{\{(.*?)\}\}/g, (_, inner) => String(evaluate(inner, inputs)));

    test(file, () => {
      expect(builds.length).toBeGreaterThanOrEqual(8);
      const steps = fields.distribution?.options?.filter((step) => step !== "none") ?? [];
      const storeGroup = fill(workflow.concurrency?.group, { ...builds[0], distribution: steps[0] });
      for (const inputs of builds) {
        expect(started(inputs)).not.toContain("distribution");
        expect(started(inputs).length).toBeGreaterThan(0);
        expect(fill(workflow.concurrency?.group, inputs)).not.toBe(storeGroup);
        expect(fill(workflow.concurrency?.["cancel-in-progress"], inputs)).toBe("true");
        expect(checked("A build takes no build_run", inputs)).toBe(false);
        expect(checked("A build takes no build_run", { ...inputs, build_run: "1" })).toBe(true);
        expect(checked("A build takes no build_run", { ...inputs, version: "1.2.3" })).toBe(true);
        for (const distribution of steps) {
          const asked = { ...inputs, distribution, build_run: "1", version: "1.2.3" };
          expect(started(asked)).toEqual(["allowed-ref", "distribution"]);
          expect(checked("This ref may use the release keys", asked)).toBe(true);
          expect(checked("A build takes no build_run", asked)).toBe(false);
          // Two store steps are never at the store together, and none is cut in the middle by the next.
          expect(fill(workflow.concurrency?.group, asked)).toBe(storeGroup);
          expect(fill(workflow.concurrency?.["cancel-in-progress"], asked)).toBe("false");
        }
      }
    });
  }
});

test("a bundle of another version than the one typed never reaches Google Play", () => {
  const dir = mkdtempSync(join(tmpdir(), "bundle-version-"));
  try {
    const manifest = join(dir, "base/manifest");
    mkdirSync(manifest, { recursive: true });
    mkdirSync(join(dir, "release"));
    // As in a bundle's manifest: the name, then the value with its length before it, then the next field.
    writeFileSync(join(manifest, "AndroidManifest.xml"), "\x12\x0bversionName\x1a\x060.1.40(\x9c");
    const zip = Bun.spawnSync(["zip", "-q", "-r", "release/release.aab", "base"], { cwd: dir });
    expect(zip.exitCode).toBe(0);
    const script = stepNamed(read("android.yml"), "The bundle is of that version");
    const exitWith = (VERSION: string) =>
      Bun.spawnSync(["bash", "-eo", "pipefail", "-c", script], {
        env: { ...process.env, RUNNER_TEMP: dir, RUN: "1", VERSION },
      }).exitCode;
    expect(exitWith("0.1.40")).toBe(0);
    for (const other of ["0.1.4", "0.1.41", "0.1.39", "1.40", "10.1.40"])
      expect([other, exitWith(other)]).toEqual([other, 1]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("the texts of a version, sent to its store", () => {
  const scripts = join(import.meta.dir, "../.github/scripts");
  const texts = JSON.parse(readFileSync(join(scripts, "store-notes.json"), "utf8"));
  for (const { store, script, MODE, limit } of [
    { store: "ios", script: "release-testflight.mjs", MODE: "external", limit: 4000 },
    { store: "android", script: "release-play.mjs", MODE: "internal", limit: 500 },
  ]) {
    test(`${store}: in every language of the app, within what the store takes`, () => {
      const languages = (codes: string[]) => [...new Set(codes.map((code) => code.split("-")[0]))].sort();
      expect(languages(Object.keys(texts[store].notes))).toEqual(languages(LOCALES.map((l) => l.code)));
      for (const lines of Object.values<string[]>(texts[store].notes)) {
        expect(lines.join("\n").length).toBeWithin(1, limit + 1);
      }
    });
    // No key is given, so a script that went on would stop at its first request with other words.
    test(`${store}: another version's are refused before the store is asked anything`, () => {
      const send = (version: string) =>
        Bun.spawnSync(["node", join(scripts, script)], {
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            MODE,
            IOS_VERSION: version,
            PLAY_VERSION: version,
            IOS_BUILD: "1",
            PLAY_VERSION_CODE: "1",
          },
        });
      const refused = send("0.0.1");
      expect(refused.exitCode).toBe(1);
      expect(refused.stderr.toString()).toContain(`${store} texts of ${texts[store].version}, not of 0.0.1`);
      expect(send(texts[store].version).stderr.toString()).toContain("Cannot complete the store request");
    });
  }

  // Apple gives a new build the languages of the one before, and lists ten of them unless asked for more.
  test("ios: a build that already has every language gets each one's new text, and goes to review", () => {
    const { version, notes } = texts.ios;
    const store = `
      const notes = new Map(${JSON.stringify(Object.keys(notes))}.map((locale) => [locale, "old"]));
      const groups = [{ id: "team", isInternalGroup: true, hasAccessToAllBuilds: true }, { id: "public", publicLinkEnabled: true }]
        .map(({ id, ...attributes }) => ({ type: "betaGroups", id, attributes }));
      let mine = groups.slice(0, 1), review = [];
      const build = { type: "builds", id: "b", attributes: { version: "1", processingState: "VALID", expired: false, buildAudienceType: "APP_STORE_ELIGIBLE" } };
      const answer = (data, status = 200) => new Response(JSON.stringify(data), { status });
      globalThis.fetch = async (address, { method, body }) => {
        const { pathname, searchParams } = new URL(address);
        const sent = body && JSON.parse(body).data;
        if (method === "GET" && pathname === "/v1/apps") return answer({ data: [{ id: "a", attributes: { bundleId: "chat.agentes.app" } }] });
        if (method === "GET" && pathname === "/v1/betaGroups") return answer({ data: groups });
        if (method === "GET" && pathname === "/v1/builds") {
          const told = [...notes].slice(0, Number(searchParams.get("limit[betaBuildLocalizations]") ?? 10));
          const externalBuildState = review.length ? "WAITING_FOR_BETA_REVIEW" : "READY_FOR_BETA_SUBMISSION";
          return answer({ data: [build], included: [
            ...told.map(([locale, whatsNew]) => ({ type: "betaBuildLocalizations", id: locale, attributes: { locale, whatsNew } })),
            { type: "preReleaseVersions", attributes: { version: "${version}", platform: "IOS" } },
            { type: "buildBetaDetails", id: "d", attributes: { autoNotifyEnabled: true, internalBuildState: "IN_BETA_TESTING", externalBuildState } },
            ...mine, ...review,
          ] });
        }
        if (method === "PATCH") notes.set(pathname.split("/").pop(), sent.attributes.whatsNew);
        else if (pathname === "/v1/betaBuildLocalizations") {
          if (notes.has(sent.attributes.locale)) return answer({ errors: [{ code: "ENTITY_ERROR.ATTRIBUTE.INVALID" }] }, 409);
          notes.set(sent.attributes.locale, sent.attributes.whatsNew);
        } else if (pathname.startsWith("/v1/betaGroups/")) mine = groups;
        else review = [{ type: "betaAppReviewSubmissions", attributes: { betaReviewState: "WAITING_FOR_REVIEW" } }];
        return answer({});
      };
      process.on("exit", () => console.log("LEFT " + JSON.stringify({ notes: Object.fromEntries(notes), groups: mine.length, review: review.length })));
    `;
    const { privateKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const { stdout, stderr } = Bun.spawnSync(
      [
        "node",
        "--import",
        `data:text/javascript,${encodeURIComponent(store)}`,
        join(scripts, "release-testflight.mjs"),
      ],
      {
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          MODE: "external",
          IOS_VERSION: version,
          IOS_BUILD: "1",
          ASC_API_KEY_ID: "k",
          ASC_API_ISSUER_ID: "i",
          ASC_API_KEY_P8: privateKey,
        },
      },
    );
    expect(stderr.toString()).toBe("");
    const left = JSON.parse(stdout.toString().split("LEFT ")[1] ?? "{}");
    const written = Object.entries<string[]>(notes).map(([language, lines]) => [language, lines.join("\n")]);
    expect(left).toEqual({ notes: Object.fromEntries(written), groups: 2, review: 1 });
  });
});

test("a desktop release branch is compared with the branch main, not with a tag named origin/main", () => {
  const dir = mkdtempSync(join(tmpdir(), "release-branch-"));
  const git = (...args: string[]) => {
    const run = Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { cwd: dir });
    if (run.exitCode) throw new Error(run.stderr.toString());
  };
  try {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "main");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    writeFileSync(join(dir, "other.txt"), "not on main");
    git("add", "other.txt");
    git("commit", "-q", "-m", "other");
    git("tag", "origin/main");
    const run = Bun.spawnSync(
      ["bash", "-eo", "pipefail", "-c", stepNamed(read("desktop.yml"), "Bump the version, commit and tag")],
      {
        cwd: dir,
        env: { ...process.env, HAS_KEY: "true", RELEASE: "fix", GITHUB_REF: "refs/heads/release/desktop-1.2.3" },
      },
    );
    expect(run.stdout.toString()).toContain("nothing else. Not so: other.txt");
    expect(run.exitCode).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("nothing is published that another updater key signed", () => {
  const minisign = (keyId: string) =>
    btoa(`untrusted comment: a\n${Buffer.concat([Buffer.from(`Ed${keyId}`), Buffer.alloc(32)]).toString("base64")}\n`);
  for (const [file, folder] of [
    ["desktop.yml", "out"],
    ["ci.yml", "native"],
  ] as const) {
    test(file, () => {
      const dir = mkdtempSync(join(tmpdir(), "updater-key-"));
      try {
        const app = join(dir, "apps/desktop/src-tauri");
        mkdirSync(app, { recursive: true });
        mkdirSync(join(dir, folder));
        writeFileSync(
          join(app, "tauri.conf.json"),
          JSON.stringify({ plugins: { updater: { pubkey: minisign("12345678") } } }),
        );
        const exitWith = (keyId: string) => {
          writeFileSync(join(dir, folder, "b.sig"), minisign(keyId));
          return Bun.spawnSync(
            ["bash", "-eo", "pipefail", "-c", stepNamed(read(file), "Signed with the key the apps carry")],
            { cwd: dir, env: { ...process.env, GITHUB_WORKSPACE: dir, RUNNER_TEMP: dir } },
          ).exitCode;
        };
        writeFileSync(join(dir, folder, "a.sig"), minisign("12345678"));
        expect(exitWith("12345678")).toBe(0);
        expect(exitWith("87654321")).toBe(1);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
