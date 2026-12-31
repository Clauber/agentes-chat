import { describe, expect, test } from "bun:test";
import type { Artifact, ArtifactContent } from "@agenteschat/client";
import { fillsPicture, type PageShown, pageOf, pageTone, valueRows } from "../../src/features/files/page";

const file = (name: string, contentType: string, text?: string): ArtifactContent => ({
  kind: "file",
  name,
  contentType,
  size: 1,
  sha256: "",
  ...(text === undefined ? {} : { text }),
});

/** A page's words as someone reads them, one line each, its marks in front. */
const read = (page: PageShown) =>
  page.kind === "words"
    ? page.lines.map((line) => {
        if (line.kind === "item") return `${"  ".repeat(line.level)}${line.mark} ${line.text}`;
        return "text" in line ? `${line.kind}: ${line.text}` : line.kind;
      })
    : page;

/** A grid's rows, a cell that stands to the right with ">" before it. */
const cells = (page: PageShown) =>
  page.kind === "grid" ? page.rows.map((row) => row.map((c) => `${c.align === "r" ? ">" : ""}${c.text}`)) : page;

const words = (text: string) => [{ text }];

describe("a file as its own small page", () => {
  test("a document: its headings, its lists with their own numbers, what is empty taking no room", () => {
    const page = pageOf("Cardápio", {
      kind: "document",
      markdown: "",
      preview: {
        count: 9,
        chars: 90,
        blocks: [
          { type: "heading", level: 1, runs: words("Cardápio de dezembro") },
          { type: "paragraph", runs: [] },
          { type: "paragraph", runs: words("Entradas da semana.") },
          { type: "paragraph", list: "ordered", runs: words("Lista de compras") },
          { type: "paragraph", list: "bullet", level: 1, runs: words("Farinha") },
          { type: "paragraph", list: "ordered", runs: words("Fornecedores") },
          { type: "heading", level: 1, runs: words("Sobremesas") },
          { type: "paragraph", list: "ordered", runs: words("Panetone") },
          { type: "blockquote", blocks: [{ type: "paragraph", runs: words("Sem glúten") }] },
        ],
      },
    });
    expect(read(page)).toEqual([
      "title: Cardápio de dezembro",
      "text: Entradas da semana.",
      "1. Lista de compras",
      "  • Farinha",
      "2. Fornecedores",
      "head: Sobremesas",
      // A new list counts from one again.
      "1. Panetone",
      "quote: Sem glúten",
    ]);
  });

  test("the steps inside a step count from one again", () => {
    const markdown = "1. Montar\n   1. Mesa\n   2. Luz\n2. Abrir\n   1. Porta\n";
    expect(read(pageOf("x", { kind: "document", markdown }))).toEqual([
      "1. Montar",
      "  1. Mesa",
      "  2. Luz",
      "2. Abrir",
      "  1. Porta",
    ]);
  });

  test("a list of tasks: what is done and what isn't, by their marks", () => {
    const markdown = "- [x] Bastidores\n- [ ] A fita que mais saiu\n- [sic] como veio\n";
    expect(read(pageOf("x", { kind: "document", markdown }))).toEqual([
      "✓ Bastidores",
      "○ A fita que mais saiu",
      "• [sic] como veio",
    ]);
  });

  test("a document says it is whole only when the page holds all of it", () => {
    const blocks = [{ type: "paragraph" as const, runs: words("Olá") }];
    const at = (preview: { count: number; chars: number }) =>
      pageOf("x", { kind: "document", markdown: "", preview: { ...preview, blocks } });
    expect(at({ count: 1, chars: 3 })).toMatchObject({ whole: true });
    expect(at({ count: 4, chars: 300 })).toMatchObject({ whole: false });
    // One long paragraph, cut on the server.
    expect(at({ count: 1, chars: 5000 })).toMatchObject({ whole: false });
  });

  test("an older document has only its Markdown: the same page from it", () => {
    const markdown = "# Resultado\n\nVendas *subiram*.\n\n- 12%\n\n```\ncódigo\n```\n";
    expect(read(pageOf("T", { kind: "document", markdown }))).toEqual([
      "title: Resultado",
      "text: Vendas subiram.",
      "• 12%",
      "code: código",
    ]);
  });

  test("a table: three columns under their names, one of numbers standing to the right", () => {
    const page = pageOf("T", {
      kind: "table",
      columns: ["Mês", "Meta", "Real", "Obs"],
      rows: [
        ["Set", "120k", "R$ 134,50", "x"],
        ["Ago", "110k"],
        ["Jul", "-", "atrasou"],
      ],
    });
    expect(cells(page)).toEqual([
      ["Mês", ">Meta", "Real"],
      ["Set", ">120k", "R$ 134,50"],
      ["Ago", ">110k", ""],
      ["Jul", ">-", "atrasou"],
    ]);
    expect(page).toMatchObject({ head: true });
  });

  test("a sheet: as many of its columns as fit, as wide as its own, its first row a heading when it is all bold", () => {
    const preview = {
      sheet: "Vendas",
      sheets: 1,
      rows: [
        ["Dia", "Pedidos", "Total", "Nota"],
        ["1", "12", "840", ""],
      ],
      widths: [60, 120, 120, 200],
      bold: [
        [true, true, true, true],
        [false, false, false, false],
      ],
      align: [
        ["l", "r", "r", "l"],
        ["l", "r", "r", "l"],
      ] as ("l" | "r")[][],
    };
    const page = pageOf("T", { kind: "spreadsheet", preview });
    expect(cells(page)).toEqual([
      ["Dia", ">Pedidos", ">Total"],
      ["1", ">12", ">840"],
    ]);
    expect(page).toMatchObject({ head: true, columns: [0.2, 0.4, 0.4] });
    expect(pageOf("T", { kind: "spreadsheet", preview: { ...preview, bold: [[true, false, true]] } })).toMatchObject({
      head: false,
    });
  });

  test("a sheet kept by an older version of the app lacks parts, and still draws", () => {
    const old = { sheet: "A", sheets: 1 } as unknown as Extract<ArtifactContent, { kind: "spreadsheet" }>["preview"];
    expect(pageOf("T", { kind: "spreadsheet", preview: old })).toMatchObject({ kind: "grid", rows: [], head: false });
  });

  test("a diff: from its first changed line, with the lines between", () => {
    const patch =
      "--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n ctx\n-if (token) redirect()\n+if (token && !expired)\n+  redirect(next)\n same\n";
    expect(pageOf("T", { kind: "diff", files: [{ path: "x", patch }] })).toEqual({
      kind: "diff",
      lines: [
        { kind: "del", text: "if (token) redirect()" },
        { kind: "add", text: "if (token && !expired)" },
        { kind: "add", text: "  redirect(next)" },
        { kind: "same", text: "same" },
      ],
    });
  });

  test("a page made in HTML by its words, as a person reads them", () => {
    const html = `<!doctype html><html><head><title>Aba</title><style>h1 > b { color: red }</style></head>
      <body data-x="a > b"><!-- rascunho <h1>não</h1> --><SCRIPT>if (a < b) document.write("<p>não</p>")</SCRIPT >
      <nav><a href="/">In&iacute;cio</a></nav><h1>Feira de <em>Natal</em><br>2026</h1>
      <p>De 10 &agrave;s 18h&nbsp;&middot; R&#36; 0 &amp; caf&#xe9; se 3 < 4
      <ul><li>Fitas<li><p>Velas</p><p>de cera</p></ul>
      <scripted-tag>Bis</scripted-tag><ol><li>Montar</li><li>Abrir</li></ol><hr/><h1>Mapa</h1><p>Além</p></body></html>`;
    expect(read(pageOf("Feira", { kind: "html", html }))).toEqual([
      "text: Início",
      "title: Feira de Natal\n2026",
      "text: De 10 às 18h · R$ 0 & café se 3 < 4",
      "• Fitas",
      "• Velas",
      "text: de cera",
      "text: Bis",
      "1. Montar",
      "2. Abrir",
      "rule",
      // As many lines as a page holds, and no more.
    ]);
  });

  test("what nobody reads ends at its own closing tag, not at one that only begins like it", () => {
    const html = `<style>a{}</styles>x</style><p title="it's > here">Fica</p><h1>Um</h1><h1>Dois</h1>`;
    expect(read(pageOf("x", { kind: "html", html }))).toEqual(["text: Fica", "title: Um", "head: Dois"]);
  });

  test("a page whose words only come once it runs shows its letters", () => {
    const html = `<body><div id="app"></div><script>render("<h1>Olá</h1>")`;
    expect(pageOf("Painel", { kind: "html", html })).toEqual({ kind: "letters", letters: "HTML" });
  });

  test("a small text file shows what it says: rows, a document, a page or the lines as they are", () => {
    expect(cells(pageOf("x", file("vendas.csv", "text/csv", 'Dia;"Total; dia"\n1;"840"\n2;910\n')))).toEqual([
      ["Dia", ">Total; dia"],
      ["1", ">840"],
      ["2", ">910"],
    ]);
    expect(read(pageOf("x", file("leia.md", "text/markdown", "# Oi\n\nTudo bem?")))).toEqual([
      "title: Oi",
      "text: Tudo bem?",
    ]);
    expect(read(pageOf("x", file("notas.txt", "text/plain", "um\n\ndois\r\ntrês")))).toEqual([
      "text: um",
      "text: dois",
      "text: três",
    ]);
    expect(read(pageOf("x", file("app.ts", "text/plain", "const a = 1;\n\nexport { a };\n")))).toEqual([
      "code: const a = 1;\n\nexport { a };",
    ]);
    // An empty one has only its type to say.
    expect(pageOf("x", file("vazio.txt", "text/plain", " \n "))).toEqual({ kind: "letters", letters: "TXT" });
  });

  test("pictures and videos stand for themselves; what can't be drawn shows its letters, from its name or its title", () => {
    expect(pageOf("x", file("a.png", "image/png"))).toEqual({ kind: "picture" });
    expect(pageOf("x", file("demo.mp4", "video/mp4"))).toEqual({ kind: "video", letters: "MP4" });
    expect(pageOf("Gravação.webm", file("gravacao", "video/webm"))).toEqual({ kind: "video", letters: "WEBM" });
    // A video the phone doesn't play is a file.
    expect(pageOf("x", file("antigo.avi", "video/x-msvideo"))).toEqual({ kind: "letters", letters: "AVI" });
    expect(pageOf("x", file("contrato.pdf", "application/pdf"))).toEqual({ kind: "letters", letters: "PDF" });
    expect(pageOf("x", file("dados", "application/octet-stream"))).toEqual({ kind: "letters", letters: "FILE" });
  });
});

describe("a file's small picture before its content is here", () => {
  const item = (title: string, kind: Artifact["kind"] = "file") => ({ kind, title });

  test("its name says whether it is drawn from edge to edge, until what is in it says better", () => {
    for (const edges of [item("vitrine.png"), item("Gravação.webm"), item("Campanha", "slides")])
      expect([edges.title, fillsPicture(edges, null)]).toEqual([edges.title, true]);
    for (const page of [item("contrato.pdf"), item("Plano", "document"), item("vitrine.png", "document")])
      expect([page.title, fillsPicture(page, null)]).toEqual([page.title, false]);
    // A video the phone doesn't play stands as a page with its letters, and a picture with no name of one as itself.
    expect(fillsPicture(item("antigo.avi"), { kind: "letters", letters: "AVI" })).toBe(false);
    expect(fillsPicture(item("captura"), { kind: "picture" })).toBe(true);
  });

  test("an uploaded file waits on the same page as the app's own of its kind", () => {
    expect([item("Plano", "document"), item("contrato.pdf")].map(pageTone)).toEqual(["words", "words"]);
    expect([item("Vendas", "spreadsheet"), item("Metas", "table"), item("vendas.csv")].map(pageTone)).toEqual([
      "cells",
      "cells",
      "cells",
    ]);
    expect([item("Ideias", "canvas"), item("fotos.zip")].map(pageTone)).toEqual(["board", "other"]);
  });
});

describe("the rows of a text of values", () => {
  test("quoted cells keep their separators, their quotes and their lines; only the rows asked for are read", () => {
    expect(valueRows('a,b\r\n"1,5","diz ""oi"""\r\n"duas\nlinhas",3', 9)).toEqual([
      ["a", "b"],
      ["1,5", 'diz "oi"'],
      ["duas\nlinhas", "3"],
    ]);
    expect(valueRows("a\tb\n1\t2\n3\t4\n", 2)).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});
