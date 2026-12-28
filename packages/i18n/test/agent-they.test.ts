import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../../..");

/** Every file holding English copy but the phone's own: the web and desktop apps, help, legal text, emails, pushes. */
const EN_FILES = [
  "packages/i18n/src/en.ts",
  "packages/i18n/src/help/pages.en.ts",
  "packages/i18n/src/legal/privacy.en.ts",
  "packages/i18n/src/legal/terms.en.ts",
  "apps/desktop/src/i18n/keys.en.ts",
  "packages/engine/src/email/words/en.ts",
  "packages/engine/src/push/messages/en.ts",
];

/** He or she for anyone, and a string of its own for agents with feminine names: English needs neither. */
const GENDERED = /\b(he|she|him|her|hers|his|himself|herself)\b|_female(_\w+)?"?:/i;

test.each(EN_FILES)("%s never calls an agent he or she", (file) => {
  const found = readFileSync(join(ROOT, file), "utf8")
    .split("\n")
    .map((line, i) => ({ line: line.trim(), at: i + 1 }))
    .filter(({ line }) => !/^(\/\/|\/\*|\*)/.test(line) && GENDERED.test(line))
    .map(({ at, line }) => `${file}:${at}: ${line}`);
  expect(found).toEqual([]);
});
