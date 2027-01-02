import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = join(import.meta.dir, "../..");
const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd }).stdout.toString();
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

/** The installed Hermes: what it says it is, and the commit of the checkout it runs from. It must be the one in the README. */
export function pinHermes(bin: string, out: string) {
  const home = resolve(dirname(bin), "../..");
  const said = Bun.spawnSync([bin, "--version"]).stdout.toString().trim();
  const pin = {
    bin,
    sha256: sha256(readFileSync(bin)),
    version: /v(\d+\.\d+\.\d+)/.exec(said)?.[1],
    commit: git(home, "rev-parse", "HEAD").trim(),
    unchanged: git(home, "status", "--porcelain") === "",
    lock: sha256(readFileSync(join(home, "uv.lock"))),
    said,
  };
  writeFileSync(join(out, "hermes.json"), `${JSON.stringify(pin, null, 2)}\n`);
  const readme = readFileSync(join(ROOT, "tools/hermes-plugin/README.md"), "utf8");
  const [, version, commit] = /Checked with Hermes ([\d.]+) \(tag `[^`]+`, commit `(\w+)`\)/.exec(readme) ?? [];
  if (!pin.unchanged || pin.version !== version || pin.commit !== commit)
    throw new Error(`Hermes isn't the one named in tools/hermes-plugin/README.md: see ${join(out, "hermes.json")}`);
}

/**
 * Whether the app was built from the files here. Its source maps hold the text of every file it was made from: each one that
 * git tracks must be what is in the checkout, which the receipt says is the commit's. `loaded`: what the browser got, by path.
 */
export async function pinWeb(dist: string, origin: string, loaded: string[]) {
  const names = (readdirSync(dist, { recursive: true }) as string[]).filter((f) => statSync(join(dist, f)).isFile());
  const tracked = new Set(git(ROOT, "ls-files").split("\n"));
  const compared = new Set<string>();
  const other = new Set<string>();
  for (const name of names.filter((f) => f.endsWith(".js.map"))) {
    const map = JSON.parse(readFileSync(join(dist, name), "utf8"));
    for (const [i, source] of (map.sources as string[]).entries()) {
      const path = relative(ROOT, resolve(dist, dirname(name), map.sourceRoot ?? "", source));
      if (!tracked.has(path)) continue;
      compared.add(path);
      if (map.sourcesContent?.[i] !== readFileSync(join(ROOT, path), "utf8")) other.add(path);
    }
  }
  const served = await Promise.all(
    [...new Set(loaded)].map(async (path) => {
      const got = sha256(await (await fetch(origin + path)).bytes());
      return { path, sha256: got, asBuilt: got === sha256(readFileSync(join(dist, path))) };
    }),
  );
  return {
    /** One digest for the whole build: of every file's name and its own digest. */
    digest: sha256(
      names
        .sort()
        .map((f) => `${sha256(readFileSync(join(dist, f)))}  ${f}\n`)
        .join(""),
    ),
    files: names.length,
    builtAt: /name="agentes-build" content="([^"]+)"/.exec(readFileSync(join(dist, "index.html"), "utf8"))?.[1],
    compared: compared.size,
    other: [...other],
    served,
  };
}
