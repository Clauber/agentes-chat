/**
 * What each control of a site opens, learned from the agents' own clicks and kept in this browser (ADR 0341 §7): the
 * next one names what is inside a panel without opening it to look. A control is written as in the list the agents
 * read, `button "Text"`, and only words of the interface are kept. `adds`: nothing says that it only shows what came
 * with a click on it, as “Add title” brings the panel of a new title each time.
 */
export type SiteMap = Record<string, { opens: string[]; at: number; adds?: true }>;
export type Learned = { by: string; opens: string[]; adds?: true };

const LIMITS = { openers: 150, opens: 40, days: 60, name: 48, told: 3_500 };
const ROW = 6;
/** More alike in one row than any instrument has are somebody's data, as the rows of a table. */
const ROW_MOST = 128;

/** `kind`: what its page says it is, which may be several words. */
export const controlKey = (kind: string, label: string) => `${kind.replaceAll('"', "")} ${JSON.stringify(label)}`;
export const controlOf = (key: string): [kind: string, label: string] => {
  const at = key.indexOf(' "');
  return [key.slice(0, at), JSON.parse(key.slice(at + 1)) as string];
};

/** A control's own words and not somebody's: no link, address, long number or sentence. */
export function ofInterface(kind: string, label: string): boolean {
  return kind !== "link" && label.length > 1 && label.length <= LIMITS.name && !/@|\d{4}|https?:/i.test(label);
}

/** Names that only count up, as one: `Kick, step {1-16}`, as an agent writes them back. Rows of data are left out. */
export function counted(keys: string[]): string[] {
  const rows = new Map<string, { numbers: number[]; all: string[] }>();
  for (const key of keys) {
    const [, before, digits, after] = /^(.*?)(\d{1,3})(\D*)$/.exec(key) ?? [];
    const row = digits === undefined ? key : `${before}{}${after}`;
    const { numbers, all } = rows.get(row) ?? { numbers: [], all: [] };
    if (digits !== undefined) numbers.push(Number(digits));
    rows.set(row, { numbers, all: [...all, key] });
  }
  return [...rows].flatMap(([row, { numbers, all }]) => {
    if (all.length > ROW_MOST) return [];
    const [min, max] = [Math.min(...numbers), Math.max(...numbers)];
    return all.length >= ROW && max - min === all.length - 1 ? [row.replace("{}", `{${min}-${max}}`)] : all;
  });
}

export function learn(map: SiteMap, { by, opens, adds }: Learned, now = Date.now()): SiteMap {
  const before = map[by];
  // What is known to show it stays that: only this once nothing said so.
  const unsure = adds && (!before || before.adds);
  const all = [...new Set([...opens, ...(before?.opens ?? [])])].slice(0, LIMITS.opens);
  const next: SiteMap = { ...map, [by]: { opens: all, at: now, ...(unsure ? { adds } : {}) } };
  const kept = Object.entries(next)
    .filter(([, { at }]) => now - at < LIMITS.days * 86_400_000)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, LIMITS.openers);
  return Object.fromEntries(kept);
}

/** `Select clip praia.mp4` opens what `Select clip ondas.mp4` did: one button for each item, the same words before. */
function itemOf(key: string) {
  const [kind, label] = controlOf(key);
  const words = label.split(" ");
  return { row: JSON.stringify([kind, ...words.slice(0, 2)]), isItem: words.length > 2 };
}

function byKind(keys: string[]) {
  const kinds = new Map<string, string[]>();
  for (const key of keys) {
    const [kind] = controlOf(key);
    kinds.set(kind, [...(kinds.get(kind) ?? []), key.slice(kind.length + 1)]);
  }
  return [...kinds].map(([kind, labels]) => `${kind} ${labels.join(", ")}`).join("; ");
}

/**
 * What the controls on the page open or bring that isn't on it now, and what those do in turn. `told`: openers this
 * agent knows about, added to as they are said.
 */
export function mapLines(map: SiteMap, present: Set<string>, told: Set<string>): string[] {
  const lines: string[] = [];
  const said = new Set<string>();
  let room = LIMITS.told;
  /** Of each row of items, one whose click is known. */
  const items = new Map<string, string>();
  for (const key of Object.keys(map).reverse()) {
    const { row, isItem } = itemOf(key);
    if (isItem) items.set(row, key);
  }
  let level = [...present];
  for (let depth = 0; level.length && depth < 4; depth++) {
    const next: string[] = [];
    /** Those that open the same, on one line. */
    const same = new Map<string, string[]>();
    const inRow = new Map<string, number>();
    for (const key of level) {
      const { row } = itemOf(key);
      inRow.set(row, (inRow.get(row) ?? 0) + 1);
      const known = map[key] ? key : items.get(row);
      const opens = known ? (map[known]?.opens.filter((k) => !present.has(k)) ?? []) : [];
      if (!known || !opens.length || said.has(known)) continue;
      const group = JSON.stringify([map[known]?.adds ? "brings" : "opens", opens]);
      same.set(group, [...(same.get(group) ?? []), known]);
      said.add(known);
      next.push(...opens);
    }
    for (const [group, keys] of same) {
      const [first = ""] = keys;
      if (keys.every((key) => told.has(key))) continue;
      const [kind, label] = controlOf(first);
      const { row, isItem } = itemOf(first);
      const name =
        isItem && (inRow.get(row) ?? 0) > 1 ? `${kind} "${label.split(" ").slice(0, 2).join(" ")} …"` : first;
      const [does, names] = JSON.parse(group) as [string, string[]];
      const line = `${name} ${does}: ${byKind(names)}`;
      if (line.length > room) continue;
      room -= line.length;
      for (const key of keys) told.add(key);
      lines.push(line);
    }
    level = next.filter((key) => !present.has(key));
  }
  return lines;
}

const plain = (name: string) => name.normalize("NFKC").toLowerCase();
/** Whether a control's words are these, one of a counted row too: `Kick, step {1-16}` holds `Kick, step 5`. */
function names(key: string, wanted: string) {
  const [, label] = controlOf(key);
  const [, before = "", from, to, after = ""] = /^(.*)\{(\d+)-(\d+)\}(.*)$/.exec(plain(label)) ?? [];
  if (from === undefined) return plain(label) === wanted;
  if (!wanted.startsWith(before) || !wanted.endsWith(after)) return false;
  const number = wanted.slice(before.length, wanted.length - after.length);
  return /^\d+$/.test(number) && Number(number) >= Number(from) && Number(number) <= Number(to);
}

/**
 * What to click now to get to a control that isn't on the page: the one there that opens it, or that opens what does.
 * None when several could, or when a click may add something: which one is the agent's to say.
 */
export function wayTo(map: SiteMap, present: ReadonlySet<string>, name: string): string | undefined {
  const known = Object.entries(map).filter(([, { adds }]) => !adds);
  let level = known.filter(([, { opens }]) => opens.some((key) => names(key, plain(name)))).map(([by]) => by);
  const tried = new Set<string>();
  for (let depth = 0; level.length && depth < 4; depth++) {
    const here = level.filter((key) => present.has(key));
    if (here.length) return here.length === 1 ? here[0] : undefined;
    const next = level.filter((key) => !tried.has(key));
    for (const key of next) tried.add(key);
    level = known.filter(([, { opens }]) => next.some((key) => opens.includes(key))).map(([by]) => by);
  }
}
