import { describe, expect, test } from "bun:test";
import type { WikiPageSummary } from "@agenteschat/client";
import { toggleTask } from "@agenteschat/client/lib/wiki";
import {
  cleanFolder,
  continueReading,
  docBlocks,
  docRuns,
  elsewhere,
  FOLDER_SHOWS,
  folderOutline,
  goodTitle,
  isWikiSlug,
  onEditors,
  parseRecents,
  searchWiki,
  splitTitleHeading,
  suggestPages,
  wikiGroups,
  wikiList,
  wikiSlugOf,
  withoutTitleHeading,
  withRecent,
} from "../../src/features/wiki/logic";

const page = (title: string, over: Partial<WikiPageSummary> = {}): WikiPageSummary => ({
  id: title,
  slug: title.toLowerCase().replace(/\s+/g, "-"),
  title,
  folder: "",
  tags: [],
  updatedAt: "2026-10-01T10:00:00.000Z",
  updatedBy: { type: "person", id: "u1" },
  ...over,
});

describe("the wiki's pages by where they are", () => {
  const pages = [
    page("Vendas", { folder: "Processos/Comercial" }),
    page("Glossário"),
    page("Deploy", { folder: "Engenharia", pinned: true }),
    page("Banco", { folder: "Engenharia" }),
    page("Rituais", { folder: "Processos" }),
  ];
  /** Each group as "name (count): its rows". */
  const said = (groups: ReturnType<typeof wikiGroups>) =>
    groups?.map((g) => `${g.name || g.kind} (${g.count}): ${g.items.map((p) => p.title).join(", ")}`);

  test("the pinned ones, the ones in no folder, then each folder with what its own folders hold", () => {
    expect(said(wikiGroups(pages))).toEqual([
      "pinned (1): Deploy",
      "pages (1): Glossário",
      "Engenharia (2): Banco",
      "Processos (2): Rituais, Vendas",
    ]);
  });

  test("inside a folder, its own pages and then its folders; a pinned one is in its place there", () => {
    expect(said(wikiGroups(pages, "Processos"))).toEqual(["pages (1): Rituais", "Comercial (1): Vendas"]);
    expect(said(wikiGroups(pages, "Engenharia"))).toEqual(["pages (2): Banco, Deploy"]);
  });

  test("a folder whose pages are all pinned still shows them under its name", () => {
    const one = [page("Deploy", { folder: "Engenharia", pinned: true })];
    expect(said(wikiGroups(one))).toEqual(["pinned (1): Deploy", "Engenharia (1): Deploy"]);
  });

  test("a folder shows its first pages and says how many it has; the one asked for shows them all", () => {
    const many = ["Atas", "Notas"].flatMap((folder) =>
      Array.from({ length: FOLDER_SHOWS + 3 }, (_, i) => page(`${folder} ${i}`, { folder })),
    );
    const sizes = (groups: ReturnType<typeof wikiGroups>) => groups?.map((g) => [g.items.length, g.more, g.count]);
    expect(sizes(wikiGroups(many))).toEqual([
      [FOLDER_SHOWS, 3, FOLDER_SHOWS + 3],
      [FOLDER_SHOWS, 3, FOLDER_SHOWS + 3],
    ]);
    expect(sizes(wikiGroups(many, "", (folder) => folder === "Notas"))).toEqual([
      [FOLDER_SHOWS, 3, FOLDER_SHOWS + 3],
      [FOLDER_SHOWS + 3, 0, FOLDER_SHOWS + 3],
    ]);
  });

  test("a page with a list of who edits is edited by the ones on it, by name or by role", () => {
    const some = { editors: { roleIds: ["r-ops"], userIds: ["u-ana"] } };
    expect(onEditors({}, "u-caio", [])).toBe(true);
    expect(onEditors(some, "u-caio", [])).toBe(false);
    expect(onEditors(some, "u-ana", [])).toBe(true);
    expect(onEditors(some, "u-caio", ["r-ops"])).toBe(true);
  });

  test("many pages in no folder come after the folders, all of them: no folder is a long way down", () => {
    const loose = Array.from({ length: FOLDER_SHOWS + 1 }, (_, i) => page(`P${i}`));
    const groups = wikiGroups([...loose, ...pages]) ?? [];
    expect(groups.map((g) => g.name || g.kind)).toEqual(["pinned", "Engenharia", "Processos", "pages"]);
    expect(groups.at(-1)?.items.length).toBe(FOLDER_SHOWS + 2);
  });

  test("nothing to show: no page yet, or a folder whose last page left it", () => {
    expect(wikiGroups([])).toBeNull();
    expect(wikiGroups(pages, "Sumiu")).toBeNull();
  });

  test("a row says where its page is only when it isn't right there", () => {
    const [sales, glossary, deploy] = pages as [WikiPageSummary, WikiPageSummary, WikiPageSummary];
    expect(elsewhere(sales, "Processos")).toBe("Comercial");
    expect(elsewhere(sales, "Processos/Comercial")).toBe("");
    expect(elsewhere(deploy, "")).toBe("Engenharia");
    expect(elsewhere(glossary, "")).toBe("");
    // A folder whose name begins with another's isn't inside it.
    expect(elsewhere(page("X", { folder: "Processos antigos" }), "Processos")).toBe("Processos antigos");
  });

  test("the folders as a tree, the ones with no page of their own too", () => {
    expect(
      folderOutline([page("Vendas", { folder: "Processos/Comercial" }), page("Deploy", { folder: "Infra" })]),
    ).toEqual([
      { path: "Infra", name: "Infra", depth: 0 },
      { path: "Processos", name: "Processos", depth: 0 },
      { path: "Processos/Comercial", name: "Comercial", depth: 1 },
    ]);
  });

  test("a folder as typed is the one the server keeps", () => {
    expect(cleanFolder(" /Processos /  Vendas  externas//")).toBe("Processos/Vendas externas");
  });

  test("a title that would break the links to it is refused before anything is written under it", () => {
    expect(["Preços 2027", "C++ e (outras)", "Dúvidas?"].filter(goodTitle)).toHaveLength(3);
    expect(["", "Preços [rascunho]", "Preços | tabela", "Item #4", "a".repeat(201)].filter(goodTitle)).toEqual([]);
  });

  test("what is typed looks in the folder one is in and the ones inside it, never beside it", () => {
    const found = (folder: string, q: string) => wikiList(pages, { folder, q })?.map((g) => [g.kind, g.count]);
    expect(found("", "vendas")).toEqual([["found", 1]]);
    expect(found("Processos", "vendas")).toEqual([["found", 1]]);
    expect(found("Engenharia", "vendas")).toEqual([]);
    expect(found("Sumiu", "vendas")).toBeUndefined();
  });

  test("a big wiki begins with what was read last, and not with what its pin already leads with", () => {
    const many = [...pages, ...Array.from({ length: 12 }, (_, i) => page(`P${i}`, { folder: "Notas" }))];
    const read = ["deploy", "p3", "vendas"];
    const first = (of: WikiPageSummary[], folder = "") => wikiList(of, { folder, read })?.[0];
    expect(first(many)?.kind).toBe("read");
    expect(first(many)?.items.map((p) => p.title)).toEqual(["P3", "Vendas"]);
    // A small one has them in sight, and a folder is where one already went to look.
    expect(first(pages)?.kind).toBe("pinned");
    expect(first(many, "Notas")?.kind).toBe("pages");
  });
});

describe("wiki search", () => {
  const pages = [
    page("Como fazer deploy", { folder: "Engenharia" }),
    page("Onboarding", { excerpt: "Primeiro dia e o deploy de teste" }),
    page("Férias", { tags: ["rh"] }),
  ];

  test("every word, accents and case ignored; title hits first", () => {
    expect(searchWiki(pages, "DEPLOY").map((p) => p.title)).toEqual(["Como fazer deploy", "Onboarding"]);
    expect(searchWiki(pages, "ferias").map((p) => p.title)).toEqual(["Férias"]);
    expect(searchWiki(pages, "rh").map((p) => p.title)).toEqual(["Férias"]);
    expect(searchWiki(pages, "deploy engenharia").map((p) => p.title)).toEqual(["Como fazer deploy"]);
    expect(searchWiki(pages, "  ")).toEqual([]);
  });

  test("the editor's [[ suggestions: titles that start with it, then those that have it", () => {
    expect(suggestPages(pages, "o").map((p) => p.title)).toEqual(["Onboarding", "Como fazer deploy"]);
    expect(suggestPages(pages, "fer").map((p) => p.title)).toEqual(["Férias"]);
  });
});

describe("wiki text", () => {
  const words = (text: string, kind: "text" | "bold" | "italic" = "text") => ({
    kind: "text" as const,
    inline: [{ kind, text }],
  });

  test("links apart from the words, with their labels; embeds as their names", () => {
    expect(docRuns("Veja [[Deploy]] e [[Processos/Vendas|vendas]].")).toEqual([
      words("Veja "),
      { kind: "link", title: "Deploy", label: { kind: "text", text: "Deploy" } },
      words(" e "),
      { kind: "link", title: "Processos/Vendas", label: { kind: "text", text: "vendas" } },
      words("."),
    ]);
    expect(docRuns("Em [[Deploy#Passos]]")).toEqual([
      words("Em "),
      { kind: "link", title: "Deploy#Passos", label: { kind: "text", text: "Deploy" } },
    ]);
    expect(docRuns("![[diagrama.png]]")).toEqual([words("diagrama.png", "italic")]);
  });

  test("a [[link]] inside bold or italic keeps the emphasis whole and takes it; in code it stays as typed", () => {
    for (const [mark, kind] of [
      ["**", "bold"],
      ["*", "italic"],
      ["_", "italic"],
    ] as const)
      expect(docRuns(`${mark}Read [[Deploy]] and [[my_page|this *one*]] first${mark} today`)).toEqual([
        words("Read ", kind),
        { kind: "link", title: "Deploy", label: { kind, text: "Deploy" } },
        words(" and ", kind),
        { kind: "link", title: "my_page", label: { kind, text: "this *one*" } },
        {
          kind: "text",
          inline: [
            { kind, text: " first" },
            { kind: "text", text: " today" },
          ],
        },
      ]);
    // Right after the mark that opens, and right before the one that closes.
    for (const [mark, kind] of [
      ["**", "bold"],
      ["*", "italic"],
      ["_", "italic"],
    ] as const) {
      const link = { kind: "link" as const, title: "Deploy", label: { kind, text: "Deploy" } };
      expect(docRuns(`${mark}[[Deploy]]${mark}`)).toEqual([link]);
      expect(docRuns(`${mark}[[Deploy]] is out${mark}`)).toEqual([link, words(" is out", kind)]);
    }
    // In a web link's own words it stays as typed, marked or not.
    expect(docRuns("[see **[[A]]** now](https://example.com)")).toEqual([
      {
        kind: "text",
        inline: [
          {
            kind: "link",
            text: "see [[A]] now",
            href: "https://example.com",
            words: [
              { kind: "text", text: "see " },
              { kind: "bold", text: "[[A]]" },
              { kind: "text", text: " now" },
            ],
          },
        ],
      },
    ]);
    expect(docRuns("https://example.com/[[A]] `[[B]]` [[C]]")).toEqual([
      { kind: "text", inline: [{ kind: "link", text: "https://example.com/", href: "https://example.com/" }] },
      { kind: "link", title: "A", label: { kind: "text", text: "A" } },
      {
        kind: "text",
        inline: [
          { kind: "text", text: " " },
          { kind: "code", text: "[[B]]" },
          { kind: "text", text: " " },
        ],
      },
      { kind: "link", title: "C", label: { kind: "text", text: "C" } },
    ]);
  });

  test("tables and rules are blocks of their own, also right under a sentence", () => {
    const blocks = docBlocks("Antes\n| PR | Estado |\n|---|---|\n| #75 | Aberto |\n\n---\n\nDepois");
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "table", "rule", "paragraph"]);
    expect(blocks[1]).toMatchObject({ header: ["PR", "Estado"], rows: [["#75", "Aberto"]] });
  });

  test("blocks, with each task's line in the text", () => {
    const blocks = docBlocks("Intro\n\n## Passos\n- [x] Abrir o PR\n- [ ] Aprovar\n- solto\n```\ncode\n```");
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "heading", "task", "task", "bullet", "code"]);
    expect(blocks[2]).toMatchObject({ kind: "task", done: true, line: 3 });
    expect(blocks[3]).toMatchObject({ kind: "task", done: false, line: 4 });
    expect(blocks[5]).toEqual({ kind: "code", text: "code" });
  });

  test("a quote's lines are one quote, and one that says what it is is told apart from its title", () => {
    const blocks = docBlocks(
      "> Um\n> Dois\n\n> [!warning]- Antes de publicar\n> Leia o [[Deploy]].\n> Depois avise.\nFim",
    );
    expect(blocks).toEqual([
      { kind: "quote", runs: [words("Um\nDois")] },
      {
        kind: "callout",
        look: "warning",
        title: [words("Antes de publicar")],
        runs: [
          words("Leia o "),
          { kind: "link", title: "Deploy", label: { kind: "text", text: "Deploy" } },
          words(".\nDepois avise."),
        ],
      },
      { kind: "paragraph", runs: [words("Fim")] },
    ]);
  });

  test("nested items and checklists sit under the item above them, and a tap ticks the box's own line", () => {
    const text = "1. Design\n   - [ ] sketch\n     - [x] colors\n2. Copy\n\nNotes";
    const blocks = docBlocks(text);
    expect(blocks.map((b) => (b.kind === "task" || b.kind === "bullet" ? [b.kind, b.level] : [b.kind]))).toEqual([
      ["bullet", 0],
      ["task", 1],
      ["task", 2],
      ["bullet", 0],
      ["paragraph"],
    ]);
    expect(toggleTask(text, 2)).toBe("1. Design\n   - [ ] sketch\n     - [ ] colors\n2. Copy\n\nNotes");
    expect(toggleTask("1. [ ] numbered", 0)).toBe("1. [x] numbered");
    expect(toggleTask(text, 0)).toBe(text);
  });

  test("slugs from the route", () => {
    expect(isWikiSlug("processos/onboarding")).toBe(true);
    expect(isWikiSlug("a b")).toBe(false);
    expect(wikiSlugOf("processos%2Fonboarding")).toBe("processos/onboarding");
    expect(wikiSlugOf("%E0")).toBeNull();
    expect(wikiSlugOf(undefined)).toBeNull();
  });
});

describe("Continuar lendo", () => {
  test("the last page opened goes first, once, per workspace, and only pages that still exist show", () => {
    let r = withRecent({}, "acme", "a");
    r = withRecent(r, "acme", "b");
    r = withRecent(r, "acme", "a");
    r = withRecent(r, "other", "z");
    expect(r).toEqual({ acme: ["a", "b"], other: ["z"] });
    const pages = [page("A", { slug: "a" }), page("B", { slug: "b" }), page("C", { slug: "c" })];
    expect(continueReading(pages, ["gone", "b", "a", "c"], 2).map((p) => p.slug)).toEqual(["b", "a"]);
  });

  test("what storage holds is read safely", () => {
    expect(parseRecents(null)).toEqual({});
    expect(parseRecents("not json")).toEqual({});
    expect(parseRecents("[1,2]")).toEqual({});
    expect(parseRecents('{"acme":["a",3,"b"],"x":"y"}')).toEqual({ acme: ["a", "b"], x: [] });
  });
});

describe("the title once", () => {
  test("the body's first heading goes when it is the title again, its line kept blank", () => {
    const body = "\n# Product Overview\n\nText\n- [ ] task";
    const out = withoutTitleHeading(body, "product overview");
    expect(out).toBe("\n\n\nText\n- [ ] task");
    expect(out.split("\n")).toHaveLength(body.split("\n").length);
  });

  test("it stays out of what one writes, and goes back as the page is saved", () => {
    for (const body of ["\n# Product Overview\n\n\nText\n- [ ] task\n", "## Product overview\nText"]) {
      const { lead, words } = splitTitleHeading(body, "Product Overview");
      expect(words).toStartWith("Text");
      expect(lead + words).toBe(body);
    }
    // A page that says nothing else yet: what is written doesn't end up in the heading.
    const { lead, words } = splitTitleHeading("# Product", "Product");
    expect(words).toBe("");
    expect(`${lead}Text`).toBe("# Product\n\nText");
    expect(splitTitleHeading("# Other\nText", "Product")).toEqual({ lead: "", words: "# Other\nText" });
  });

  test("a different first heading, or text first, stays", () => {
    expect(withoutTitleHeading("# Other\nText", "Product")).toBe("# Other\nText");
    expect(withoutTitleHeading("Intro\n# Product", "Product")).toBe("Intro\n# Product");
  });

  test("a very long first line is read in linear time", () => {
    const body = `# a${"\t".repeat(100_000)}a\nText`;
    const started = performance.now();
    expect(withoutTitleHeading(body, "Product")).toBe(body);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
