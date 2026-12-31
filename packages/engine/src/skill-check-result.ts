import type { schema } from "@agenteschat/db";

/** How an evaluated change to a skill came out (ADR 0348 §3), read by who settles it, who tells it and the apps' API. */
export type SkillCheck = schema.SkillCheck;
export type SkillFinding = schema.SkillFinding;
export type SkillTest = schema.SkillTest;

const FAILURES: readonly SkillFinding["kind"][] = ["meaning", "test"];

/** It failed: the AI didn't pass it, or an agent stopped doing its work with it. It goes back to who made it. */
export const failedCheck = (check: SkillCheck) => check.findings.some((f) => FAILURES.includes(f.kind));

/** The code found something a person looks at before it goes in: a new address, a file that runs, a permission. */
export const flaggedCheck = (check: SkillCheck) => check.findings.some((f) => !FAILURES.includes(f.kind));

/** Why a change failed, in the check's one line: the first agent it broke, else what the AI's reading said. */
export const skillFailure = (check: SkillCheck | null): string | null =>
  check?.tests?.find((t) => !t.ok && t.why)?.why ?? check?.why ?? null;
