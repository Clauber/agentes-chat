import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const git = (...args: string[]) =>
  Bun.spawnSync(["git", ...args], { cwd: join(import.meta.dir, "../..") })
    .stdout.toString()
    .trim();

/** The commit under test, and whether the tree had anything besides it: a receipt is for that exact code. */
export const revision = () => ({ sha: git("rev-parse", "HEAD"), clean: git("status", "--porcelain") === "" });

/** One criterion's receipt: what was checked, what was seen, pass or fail. Written however the work ends. */
export async function criterion(
  out: string,
  id: number,
  title: string,
  work: (r: {
    check: (what: string, pass: boolean, saw?: unknown) => void;
    evidence: (file: string) => string;
    /** Something this criterion would also want, and why it has none of it here. */
    notRun: (what: string) => void;
  }) => Promise<void>,
): Promise<boolean> {
  const startedAt = new Date().toISOString();
  const checks: { what: string; pass: boolean; saw?: unknown }[] = [];
  const evidence: string[] = [];
  const notRun: string[] = [];
  let error: string | undefined;
  try {
    await work({
      notRun: (what) => void notRun.push(what),
      check(what, pass, saw) {
        checks.push({ what, pass, ...(saw === undefined ? {} : { saw }) });
        console.log(`  ${pass ? "ok  " : "FAIL"} ${id}. ${what}${pass ? "" : ` — saw ${JSON.stringify(saw)}`}`);
      },
      evidence(file) {
        evidence.push(file);
        return join(out, file);
      },
    });
  } catch (e) {
    error = e instanceof Error ? (e.stack ?? e.message) : String(e);
    console.log(`  FAIL ${id}. ${error}`);
  }
  const pass = !error && checks.length > 0 && checks.every((c) => c.pass);
  mkdirSync(out, { recursive: true });
  const receipt = {
    criterion: id,
    title,
    result: pass ? "pass" : "fail",
    revision: revision(),
    startedAt,
    finishedAt: new Date().toISOString(),
    checks,
    evidence,
    ...(notRun.length ? { notRun } : {}),
    ...(error ? { error } : {}),
  };
  writeFileSync(join(out, `criterion-${id}.json`), `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(`${pass ? "PASS" : "FAIL"} criterion ${id}: ${title}`);
  return pass;
}
