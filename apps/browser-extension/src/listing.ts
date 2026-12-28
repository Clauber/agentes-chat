/** One control of the page, as the list an agent reads names it. `state`: checked, pressed and the like. */
export interface Listed {
  ref: () => string;
  kind: string;
  label: string;
  /** What it holds, as the list writes it: ` = "x"`, ` checked`, or nothing. */
  holds: string;
  /** Words it stands by, when others on the list have its name. */
  by?: string;
  /** What it shows that its name doesn't say. */
  shows?: string;
}
type Numbered = { kind: string; before: string; after: string; from: number; items: Listed[] };

const ROW = 6;
const written = ({ ref, kind, label, holds, by, shows }: Listed) => {
  const more = [by && ` by ${JSON.stringify(by)}`, shows && ` showing ${JSON.stringify(shows)}`];
  return [ref(), `${kind} ${JSON.stringify(label)}${more.filter(Boolean).join("")}${holds}`] as const;
};

function numbered(item: Listed): Numbered | null {
  // A value of its own is worth its line.
  if (item.holds.startsWith(" =")) return null;
  const [, before, digits, after] = /^(.*?)(\d{1,6})(\D*)$/.exec(item.label) ?? [];
  if (before === undefined || after === undefined) return null;
  return { kind: item.kind, before, after, from: Number(digits), items: [item] };
}

/**
 * The lines of the list, each by a key that stays while the control does. Controls in a row that only count up, like
 * the steps of a drum machine or the days of a month, take one line: their names say how to reach each one.
 */
export function* listed(controls: Iterable<Listed>): Generator<[key: string, line: string]> {
  let row: Numbered | null = null;
  function* lines(): Generator<[string, string]> {
    if (!row) return;
    const { items, kind, from } = row;
    const [first, last] = [items[0], items.at(-1)];
    if (items.length < ROW || !first || !last) {
      for (const item of items) {
        const [ref, line] = written(item);
        yield [ref, `${ref} ${line}`];
      }
      return;
    }
    const states = [...new Set(items.map((item) => item.holds.trim()))].filter(Boolean);
    const marks = states.map((state) => {
      const on = items.flatMap((item, i) => (item.holds.trim() === state ? [from + i] : []));
      return `, ${state}: ${on.join(", ")}`;
    });
    const names = `${JSON.stringify(first.label)} to ${JSON.stringify(last.label)}`;
    const shown = items.flatMap(({ shows }, i) => (shows ? [`${from + i} ${JSON.stringify(shows)}`] : []));
    const showing = shown.length ? `, showing: ${shown.join(", ")}` : "";
    yield [names, `${items.length} ${kind} in a row, ${names}${marks.join("")}${showing}`];
  }
  for (const item of controls) {
    const one = numbered(item);
    const goes =
      row && one?.kind === row.kind && one.before === row.before && one.after === row.after
        ? one.from === row.from + row.items.length
        : false;
    if (row && goes) {
      row.items.push(item);
      continue;
    }
    yield* lines();
    row = one;
    if (!one) {
      const [ref, line] = written(item);
      yield [ref, `${ref} ${line}`];
    }
  }
  yield* lines();
}

/** Whether the list of these takes more than so many lines. It counts no further than that. */
export function isLong(controls: Iterable<Omit<Listed, "ref">>, most: number) {
  function* each(): Generator<Listed> {
    for (const control of controls) yield { ...control, ref: () => "" };
  }
  let lines = 0;
  for (const _ of listed(each())) if (++lines > most) return true;
  return false;
}
