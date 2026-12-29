/** A page as an agent reads it, which its browser writes: a line for each control, and one for a row of alike ones. */
const TEXT = '"(?:[^"\\\\]|\\\\.)*"';
const LINE = new RegExp(`^(?:e?\\d+ )?(\\S+) (?:in a row, )?(${TEXT})(?: by (${TEXT}))?(.*)$`);

export interface PageLine {
  /** What it is: `button`, `select`. */
  kind: string;
  name: string;
  /** The words it stands by, when others have its name. */
  by: string;
  /** What it holds: ` = "120"`, ` pressed`, ` collapsed`. */
  holds: string;
}

/** Its controls. The text of the page, which comes after them, is left out. */
export const pageLines = (page: string) =>
  (page.split("\nText:")[0] ?? "").split("\n").filter((line) => /^e?\d+ /.test(line));
/** Those that work can begin at, without their handles: a link leads away, and a question folded up is for reading. */
export const placesIn = (page: string) =>
  pageLines(page)
    .filter((line) => !/^e\d+ (link|summary) /.test(line))
    .slice(0, 160)
    .map((line) => line.replace(/^e\d+ /, "").slice(0, 160));

export function pageLine(line: string): PageLine | undefined {
  const [, kind = "", name = "", by = '""', holds = ""] = LINE.exec(line) ?? [];
  try {
    return name ? { kind, name: String(JSON.parse(name)), by: String(JSON.parse(by)), holds } : undefined;
  } catch {
    // Cut in the middle of a name.
  }
}

const ONE_OF = new RegExp(`^ (?:pressed|checked), one of (${TEXT}): (.+)$`);
/** What the page calls the few buttons of which this one is on, and their names: `pressed, one of "Sound": Soft | 808`. */
export function choiceOf({ holds }: PageLine) {
  const [, name, all] = ONE_OF.exec(holds) ?? [];
  return name && all ? { name: String(JSON.parse(name)), all: all.split(" | ") } : undefined;
}

/** Controls that only count up, which the list gives one line: `32 button in a row, "Kick, step 1" to "Kick, step 32"`. */
export interface PageRow {
  before: string;
  after: string;
  from: number;
  to: number;
  /** The numbers of those that are on. */
  on: number[];
}
const TO = new RegExp(`^ to ${TEXT}(?:.*?, (?:pressed|checked|selected): ([\\d, -]+))?`);
export const pageRows = (page: string): PageRow[] =>
  pageLines(page).flatMap((line) => {
    const { name = "", holds = "" } = (/^\d+ \S+ in a row, /.test(line) && pageLine(line)) || {};
    const [, before, first, after] = /^(.*?)(\d{1,6})(\D*)$/.exec(name) ?? [];
    const row = TO.exec(holds);
    if (!row || before === undefined || after === undefined) return [];
    const from = Number(first);
    const on = (row[1] ?? "").split(",").flatMap((run) => {
      const [one = Number.NaN, last = one] = run.trim().split("-").map(Number);
      return last >= one ? Array.from({ length: last - one + 1 }, (_, i) => one + i) : [];
    });
    return [{ before, after, from, to: from + Number.parseInt(line, 10) - 1, on }];
  });

export const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** As a script names it: `Notes @ Bass`. */
export const calledAs = ({ name, by }: Pick<PageLine, "name" | "by">) => (by ? `${name} @ ${by}` : name);
