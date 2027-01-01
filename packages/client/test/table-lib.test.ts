import { describe, expect, test } from "bun:test";
import { parseMarkdown, TABLE_FILL_MAX, tableFill, tableSparse } from "../src/lib/markdown";
import {
  linkedName,
  linkSite,
  TABLE_PREVIEW_ROWS,
  tableCellRead,
  tableColumnKinds,
  tablePreviewed,
  tableTsv,
} from "../src/lib/table";

const rows = (...cells: string[][]) => cells.map((r) => r.map(tableCellRead));

describe("a table's columns by what they hold", () => {
  test("a count, a long name, a link, a number with its unit and a short word", () => {
    const table = rows(
      ["1", "Tecelagem Aurora Indústria Têxtil Ltda.", "https://www.aurora.example/", "21 dias", "Respondeu"],
      [
        "2",
        "Fios do Vale Comércio e Representações S.A.",
        "[Fios do Vale](https://fios.example)",
        "R$ 16,90",
        "Aguardando",
      ],
      ["3", "Malharia Horizonte", "<https://horizonte.example>", "1.000 m", "Recusou"],
    );
    expect(tableColumnKinds(table, 5)).toEqual(["index", "text", "link", "number", "short"]);
  });

  test("numbers only count the rows in the first column; elsewhere they are numbers", () => {
    expect(tableColumnKinds(rows(["a", "1"], ["b", "2"]), 2)).toEqual(["short", "number"]);
  });

  test("a column of links with a word or two among them is still a column of links; an empty one is short", () => {
    const table = rows(["https://a.example", ""], ["—", ""], ["https://b.example", ""]);
    expect(tableColumnKinds(table, 2)).toEqual(["link", "short"]);
  });

  test("2,000 columns over 2,000 rows of one cell are read from the cells there are", () => {
    const table = rows(...Array.from({ length: 2_000 }, () => ["x"]));
    let read = 0;
    const counted = table.map(
      (row) =>
        new Proxy(row, {
          get: (cells, at) => {
            if (typeof at === "string" && /^\d+$/.test(at)) read++;
            return Reflect.get(cells, at);
          },
        }),
    );
    const kinds = tableColumnKinds(counted, 2_000);
    expect(kinds).toHaveLength(2_000);
    expect(new Set(kinds)).toEqual(new Set(["short"]));
    expect(read).toBe(2_000);
  });

  test("a cell is only a link when nothing else is in it", () => {
    expect(tableCellRead(" [Site](https://a.example) ")).toEqual({ text: "Site", link: true });
    expect(tableCellRead("see https://a.example")).toEqual({ text: "see https://a.example", link: false });
    expect(tableCellRead("https://a.example/文档").link).toBe(true);
    expect(tableCellRead("https://a.example/x，已确认").link).toBe(false);
    expect(tableCellRead("**Aurora**")).toEqual({ text: "Aurora", link: false });
  });
});

describe("a link's site", () => {
  test("the host without www, the path or the scheme; null for anything but a web address", () => {
    expect(linkSite("https://www.tecelagemaurora.com.br/contato?x=1")).toBe("tecelagemaurora.com.br");
    expect(linkSite("http://Shop.Example.com")).toBe("shop.example.com");
    expect(linkSite("mailto:ana@example.com")).toBeNull();
    expect(linkSite("not a link")).toBeNull();
  });

  test("a link in plain words says where it leads, once", () => {
    expect(linkedName("October", "https://www.example.com/a?b=1")).toBe("October (example.com)");
    expect(linkedName("bank.example.com", "https://bank.example.com@example.net/x")).toBe(
      "bank.example.com (example.net)",
    );
    expect(linkedName("https://example.com/a", "https://example.com/a")).toBe("https://example.com/a");
    expect(linkedName("Write to us", "mailto:ana@example.com")).toBe("Write to us (ana@example.com)");
    expect(linkedName("Chart", "data:image/png;base64,AAAA")).toBe("Chart");
  });
});

describe("a table copied", () => {
  test("cells split by tabs, rows by lines, a tab or a break inside a cell turned into a space", () => {
    expect(
      tableTsv(["Name", "Site"], [["Aurora\tLtda.", "a.example"], ["Vale", "b.example\nhome"], ["Horizonte"]]),
    ).toBe("Name\tSite\nAurora Ltda.\ta.example\nVale\tb.example home\nHorizonte\t");
  });

  test("columns with no names bring no empty row on top", () => {
    expect(tableTsv(["", " "], [["Aurora", "a.example"], ["Vale"]])).toBe("Aurora\ta.example\nVale\t");
  });

  test("a row of a table with mostly missing cells ends at its last one", () => {
    const header = Array.from({ length: 2_000 }, (_, c) => `c${c}`);
    const lines = tableTsv(header, Array(2_000).fill(["x"])).split("\n");
    expect(lines[0]).toBe(header.join("\t"));
    expect(new Set(lines.slice(1))).toEqual(new Set(["x"]));
  });

  test("a table long as a page of rows, each a few cells short, is filled in as ever", () => {
    const short = (rows: number) => Array.from({ length: rows }, () => ["x"]);
    expect(tableSparse(short(TABLE_FILL_MAX / 4), 5)).toBe(false);
    expect(tableSparse(short(TABLE_FILL_MAX / 4 + 1), 5)).toBe(true);
    expect(
      tableSparse(
        Array.from({ length: TABLE_FILL_MAX }, () => ["a", "b", "c"]),
        3,
      ),
    ).toBe(false);
  });

  describe("what the tables of one text may fill in", () => {
    const table = (columns: number, rows: number) =>
      [`|${"a|".repeat(columns)}`, "|---|", ...Array(rows).fill("|1|")].join("\n");
    const fillOf = (...texts: string[]) => tableFill(texts, (text) => parseMarkdown(text, { details: true }));

    test("the whole of it while together they stay under it, an equal share past it", () => {
      expect(fillOf("words")).toBe(TABLE_FILL_MAX);
      expect(fillOf(Array(20).fill(table(5, 20)).join("\n\n"))).toBe(TABLE_FILL_MAX);
      const wide = table(1_000, 10);
      expect(fillOf(wide)).toBe(TABLE_FILL_MAX);
      expect(fillOf(`${wide}\n\n${wide}`)).toBe(TABLE_FILL_MAX / 2);
      expect(fillOf(wide, wide)).toBe(TABLE_FILL_MAX / 2);
      // A full table takes no share.
      expect(fillOf([wide, "|a|b|\n|---|---|\n|1|2|", wide].join("\n\n"))).toBe(TABLE_FILL_MAX / 2);
    });

    test("collapsed blocks count, one inside another too", () => {
      const wide = table(1_000, 10);
      const inside = `<details>\n<summary>s</summary>\n\n${wide}\n\n</details>`;
      const nested = `<details>\n\n${inside}\n\n</details>`;
      expect(fillOf([wide, inside, nested, wide].join("\n\n"))).toBe(TABLE_FILL_MAX / 4);
    });

    test("collapsed blocks nested without end are not all read", () => {
      let read = 0;
      const source = `${"<details>\n".repeat(2_000)}${table(3, 1)}`;
      const fill = tableFill([source], (text) => {
        read += text.length;
        return parseMarkdown(text, { details: true });
      });
      expect(fill).toBe(0);
      expect(read).toBeLessThanOrEqual(10 * source.length);
    });
  });

  test("a long table shows its first rows only when more than two are left out", () => {
    expect(tablePreviewed(TABLE_PREVIEW_ROWS + 2)).toBe(false);
    expect(tablePreviewed(TABLE_PREVIEW_ROWS + 3)).toBe(true);
  });
});
