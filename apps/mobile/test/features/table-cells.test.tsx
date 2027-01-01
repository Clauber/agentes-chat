import { describe, expect, test } from "bun:test";
import type { Inline } from "../../src/features/chat/logic";
import { given } from "../native";
import { press, show, tell } from "../render";

const { Table } = await import("../../src/features/chat/MessageSpans");
const { MessageText } = await import("../../src/features/chat/MessageText");
const { WikiDoc } = await import("../../src/features/wiki/WikiDoc");
const { MarkedProse, ProseDiff } = await import("../../src/features/shared/ProseDiff");

const { fitTableColumns, tableColumnWidths } = await import("../../src/features/chat/logic");

const cell = (text: string) => [{ kind: "text" as const, text }];

async function drawn(columns: number, rows: Inline[][][], full = false) {
  const header = Array.from({ length: columns }, () => cell("a"));
  const table = <Table header={header} rows={rows} align={header.map(() => "left" as const)} full={full} />;
  await show(<div data-testid="table">{table}</div>, { seed: false });
  return document.querySelector('[data-testid="table"]') as HTMLElement;
}

test("a row short of a cell draws as one with that cell empty", async () => {
  const short = (await drawn(4, Array(3).fill([cell("x")]))).innerHTML;
  const whole = (await drawn(4, Array(3).fill([cell("x"), [], [], []]))).innerHTML;
  expect(short).toBe(whole);
});

test.each([false, true])(
  "2,000 columns over 2,000 rows of one cell draw the cells there are (full: %p)",
  async (full) => {
    const table = await drawn(2_000, Array(2_000).fill([cell("x")]), full);
    expect(table.textContent).toBe("a".repeat(2_000) + "x".repeat(2_000));
    // Each cell is its box and its words, each row one box more.
    expect(table.querySelectorAll("*").length).toBeLessThan(5 * 4_000);
  },
  60_000,
);

test("each column is as wide as it was measured, also when one measures again", async () => {
  // A mention's name may load later: the unseen copy stays, and its columns can say another width.
  const words = [cell("a"), cell("long enough"), [{ kind: "mention" as const, text: "@ada" }]];
  const table = await drawn(3, [words]);
  // The copy's columns, then the box.
  const columns = Array.from(table.querySelectorAll("*"), (el) => given.get(el)).filter((p) => p?.onLayout);
  expect(columns).toHaveLength(4);
  const say = (at: number, width: number) => columns[at]?.onLayout({ nativeEvent: { layout: { width, height: 20 } } });
  const widths = () => {
    const box = table.querySelectorAll("*");
    const sized = Array.from(box, (el) => given.get(el)?.style).filter((style) => Array.isArray(style));
    return sized.flatMap((style) => style.flat().filter((s: { width?: number } | null) => s?.width)).slice(0, 3);
  };
  const fitted = (...sizes: number[]) =>
    fitTableColumns(
      tableColumnWidths([cell("a"), cell("a"), cell("a")], [words], { ...sizes }),
      ["short", "short", "short"],
      1_000,
    ).widths.map((width) => ({ width }));
  await tell(() => {
    say(3, 1_000);
    say(0, 40);
    say(1, 120);
    say(2, 60);
  });
  expect(widths()).toEqual(fitted(40, 120, 60));
  await tell(() => say(1, 200));
  expect(widths()).toEqual(fitted(40, 200, 60));
});

test("a table of nothing but columns costs what they are, not their square", async () => {
  const cost = async (draw: Promise<unknown>) => {
    const began = performance.now();
    await draw;
    return performance.now() - began;
  };
  // One more column each time: the widths of a table seen before are kept, and nothing measures again.
  const table = (columns: number) => drawn(columns, []);
  const list = (boxes: number) => {
    const names = Array.from({ length: boxes }, (_, i) => `box ${i}`);
    return show(
      names.map((name) => <div key={name}>a</div>),
      { seed: false },
    );
  };
  await table(8_000);
  await list(8_000);
  const ratio = (await cost(table(8_001))) / (await cost(list(8_001)));
  // Against as many plain boxes, which a busy machine slows as much: some 10 to 30 times them, and the square near 150.
  expect(ratio).toBeLessThan(80);
}, 60_000);

describe("several tables in one text", () => {
  const wide = [`|${"a|".repeat(1_000)}`, "|---|", ...Array(10).fill("|x|")].join("\n");
  const small = "|b|b|b|\n|---|---|---|\n|y|";
  const elements = async (text: string, page: boolean) => {
    const drawn = page ? <WikiDoc body={text} pages={[]} /> : <MessageText body={text} />;
    await show(<div data-testid="text">{drawn}</div>, { seed: false });
    return document.querySelectorAll('[data-testid="text"] *').length;
  };

  test.each([false, true])(
    "together they fill in no more than one may (page: %p)",
    async (page) => {
      // A header's cell is two elements; filled in, each table would be ten rows more of them, twice.
      const four = await elements(Array(4).fill(wide).join("\n\n"), page);
      expect(four).toBeLessThan(4 * 3 * 1_000);
    },
    60_000,
  );

  test.each([false, true])(
    "ordinary ones are each as they are alone (page: %p)",
    async (page) => {
      const one = await elements(small, page);
      const two = await elements(`${small}\n\n${small}`, page);
      const three = await elements(`${small}\n\n${small}\n\n${small}`, page);
      expect(three - two).toBe(two - one);
    },
    60_000,
  );

  test("a change to a text shares it between its blocks", async () => {
    const before = [wide, "old", wide].join("\n\n");
    await show(<MarkedProse before={before} after={before.replace("old", "new")} />, { seed: false });
    expect(document.querySelectorAll("*").length).toBeLessThan(2 * 3 * 1_000);
    const lines = (["add", "del"] as const).flatMap((kind) => wide.split("\n").map((text) => ({ kind, text })));
    await show(<ProseDiff lines={lines} />, { seed: false });
    expect(document.querySelectorAll("*").length).toBeLessThan(2 * 3 * 1_000);
  }, 60_000);

  test("one in a collapsed block counts with the others", async () => {
    await show(<MessageText body={`${wide}\n\n<details>\n<summary>More</summary>\n\n${wide}\n\n</details>`} />, {
      seed: false,
    });
    expect(document.querySelectorAll("*").length).toBeLessThan(3 * 1_000);
    await press("More");
    expect(document.querySelectorAll("*").length).toBeLessThan(2 * 3 * 1_000);
  }, 60_000);
});
