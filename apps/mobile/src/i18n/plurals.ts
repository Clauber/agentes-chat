import type { AppLocale } from "@agenteschat/i18n/locale";
import { fillPluralGaps, type LocaleStrings } from "@agenteschat/i18n/plurals";

/**
 * The plural forms `fillPluralGaps` adds for a language ("many", "zero"), asked of it on one key: the list of languages
 * stays the shared package's own.
 */
const added = new Map<AppLocale, readonly string[]>();
function formsAdded(code: AppLocale): readonly string[] {
  let forms = added.get(code);
  if (!forms) {
    forms = Object.keys(fillPluralGaps(code, { k_other: "" }))
      .filter((k) => k !== "k_other")
      .map((k) => k.slice("k_".length));
    added.set(code, forms);
  }
  return forms;
}

/**
 * `fillPluralGaps` without copying what it leaves as it was: only the objects that get a form are new, every other
 * branch is the one given. The shared strings are some 19 thousand, and a launch in Portuguese copied them all.
 */
export function withPluralGaps(code: AppLocale, strings: LocaleStrings): LocaleStrings {
  const forms = formsAdded(code);
  if (forms.length === 0) return strings;
  const walk = (node: LocaleStrings): LocaleStrings => {
    let out: LocaleStrings | null = null;
    for (const key of Object.keys(node)) {
      const value = node[key] as string | LocaleStrings;
      if (typeof value !== "string") {
        const next = walk(value);
        if (next !== value) {
          out ??= { ...node };
          out[key] = next;
        }
        continue;
      }
      if (!key.endsWith("_other")) continue;
      const base = key.slice(0, -"_other".length);
      for (const form of forms) {
        const name = `${base}_${form}`;
        if (name in node) continue;
        out ??= { ...node };
        out[name] = value;
      }
    }
    return out ?? node;
  };
  return walk(strings);
}

const one = (n: number) => (n === 1 ? "one" : "other");
/** Round millions have a form of their own ("un millón de personas"). */
const orMillions = (rule: (n: number) => string) => (n: number) => (n !== 0 && n % 1e6 === 0 ? "many" : rule(n));
const slavic = (isOne: (n: number) => boolean) => (n: number) => {
  if (!Number.isInteger(n)) return "other";
  if (isOne(n)) return "one";
  return n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "few" : "many";
};

/** CLDR's rules by language, for an engine without Intl.PluralRules (Hermes). None listed: one form, `other`. */
const RULES: Partial<Record<AppLocale, (n: number) => string>> = {
  en: one,
  "pt-BR": orMillions((n) => (n < 2 ? "one" : "other")),
  es: orMillions(one),
  fr: orMillions((n) => (n < 2 ? "one" : "other")),
  de: one,
  it: orMillions(one),
  nl: one,
  tr: one,
  pl: slavic((n) => n === 1),
  ru: slavic((n) => n % 10 === 1 && n % 100 !== 11),
};

/** The plural form `code` writes `n` things in, as Intl.PluralRules names it. */
export const pluralForm = (code: AppLocale, n: number) => RULES[code]?.(Math.abs(n)) ?? "other";
