import { expect, test } from "bun:test";
import { readWikiGitNote, writeWikiGitNote } from "../src/wiki-git-format";
import { wikiGitLinks } from "../src/wiki-git-links";

const both = { title: null, tags: null };

test("a header is read apart from the text, whoever wrote it", () => {
  const obsidian =
    '---\ntitle: "Plano: 2027"\ntags:\n  - Vendas\n  - "#q1"\naliases: [Meta]\ncssclass: wide\n---\n\n# Oi\n';
  expect(readWikiGitNote(obsidian)).toMatchObject({
    title: "Plano: 2027",
    tags: ["vendas", "q1"],
    aliases: ["Meta"],
    body: "# Oi\n",
  });
  const cases: [string, object][] = [
    [
      "---\r\ntitle: Notas # interno\r\ntags: a, b\r\n---\r\nTexto\r\n",
      { title: "Notas", tags: ["a", "b"], body: "Texto\r\n" },
    ],
    ["---\ntype: person\nlinks:\n- a\n---", { title: null, tags: null, body: "" }],
    ["---\ntitle: >\n  Longo\n  demais\ntags: []\n---\nx", { title: null, tags: [], body: "x" }],
    ["---\ntitle: '30/out'\n---\nx", { title: "30\u2215out", body: "x" }],
    ["---\ntitle: 日本語\n---\nx", { title: null, body: "x" }],
  ];
  for (const [text, read] of cases) expect(readWikiGitNote(text)).toMatchObject(read);
});

test("a rule over words, an open header and plain text are the text itself", () => {
  for (const text of [
    "---\n\nWords\n\n---\nmore",
    "---\ntitle: never closed\n",
    "# Title\n---\na: b\n---\n",
    "---\n---\nx",
    "",
  ])
    expect(readWikiGitNote(text)).toMatchObject({ header: null, title: null, tags: null, body: text });
});

test("writing changes only its own lines and gives a file no header it doesn't need", () => {
  const had = "---\ntype: company # ours\ntags:\n  - a\ntitle: Old\ncustom:\n  nested: true\n---\n\n";
  const text = `${had}Body\n`;
  const note = readWikiGitNote(text);
  expect(writeWikiGitNote(note.header, both, note.body)).toBe(text);
  expect(writeWikiGitNote(had, { title: "New: name", tags: ["a", "b c"] }, "Body\n")).toBe(
    '---\ntype: company # ours\ntags:\n  - a\n  - b c\ntitle: "New: name"\ncustom:\n  nested: true\n---\n\nBody\n',
  );
  expect(writeWikiGitNote(had, { title: null, tags: [] }, "Body\n")).toContain("\ntags: []\ntitle: Old\n");
  expect(writeWikiGitNote(null, both, "Body\n")).toBe("Body\n");
  expect(writeWikiGitNote(null, { title: "Release notes", tags: ["true", "v2"] }, "Body\n")).toBe(
    '---\ntitle: Release notes\ntags: ["true", v2]\n---\n\nBody\n',
  );
  expect(writeWikiGitNote("---\r\nid: 1\r\n---\r\n", { title: "A", tags: null }, "x")).toBe(
    "---\r\nid: 1\r\ntitle: A\r\n---\r\nx",
  );
  expect(writeWikiGitNote("---\nid: 1\n---", { title: "A", tags: null }, "x")).toBe("---\nid: 1\ntitle: A\n---\nx");
  expect(writeWikiGitNote("---\nid: 1\n---", both, "x")).toBe("---\nid: 1\n---\nx");
});

test("what a page says comes back the same from its file", () => {
  for (const title of ["Release notes", "Vendas: 1º tri", "30\u2215out", "2026", 'O "novo" plano', "no"]) {
    const file = writeWikiGitNote(null, { title, tags: ["a", "1", "x, y"] }, "---\nNote: typed\n---\nx");
    expect(readWikiGitNote(file)).toMatchObject({ title, tags: ["a", "1", "x, y"], body: "---\nNote: typed\n---\nx" });
  }
});

const links = wikiGitLinks(
  [
    { path: "Team/release-notes.md", title: "Release notes", slug: "release-notes", aliases: ["novidades"] },
    { path: "People/ana lima.md", title: "Ana Lima", slug: "ana-lima", aliases: [] },
    { path: "People/deploy.md", title: "Deploy", slug: "deploy-2", aliases: [] },
    { path: "Team/deploy.md", title: "Deploy", slug: "deploy", aliases: [] },
  ],
  ["secret-plan"],
  "docs/wiki",
);
const toFile = (body: string, had?: string) =>
  links.write(links.read(body, "Team/x.md", "wiki"), "Team/x.md", "file", had);
const toPage = (text: string, had?: string) =>
  links.write(links.read(text, "Team/x.md", "file"), "Team/x.md", "wiki", had);

test("a page's links open its files from Obsidian and GBrain, and the other way round", () => {
  const cases: [string, string][] = [
    ["See [[Release notes]].", "See [[docs/wiki/Team/release-notes|Release notes]]."],
    ["[[Release notes#Next|what's next]]", "[[docs/wiki/Team/release-notes#Next|what's next]]"],
    ["[[release notes]]", "[[docs/wiki/Team/release-notes|release notes]]"],
    ["[[deploy-2|Deploy]] [[Deploy]]", "[[docs/wiki/People/deploy|Deploy]] [[docs/wiki/Team/deploy|Deploy]]"],
    ["[[Secret plan]] [[Nowhere]] ![[photo.png]]", "[[Secret plan]] [[Nowhere]] ![[photo.png]]"],
    ["`[[Deploy]]`\n```\n[[Deploy]]\n```\n", "`[[Deploy]]`\n```\n[[Deploy]]\n```\n"],
  ];
  for (const [page, file] of cases) expect([toFile(page), toPage(file, page)]).toEqual([file, page]);
});

test("a file's links become the page's title however they are written", () => {
  const cases: [string, string][] = [
    ["[[release-notes]]", "[[Release notes]]"],
    ["[[docs/wiki/Team/release-notes]]", "[[Release notes]]"],
    ["[[Team/release-notes]]", "[[Release notes]]"],
    ["[[Novidades]]", "[[Release notes]]"],
    ["[Ana](../People/ana%20lima.md#Sobre)", "[[Ana Lima#Sobre|Ana]]"],
    ["[notes](release-notes.md)", "[[Release notes|notes]]"],
    [
      "[site](https://example.com/a.md) [out](../../x.md) ![pic](release-notes.md)",
      "[site](https://example.com/a.md) [out](../../x.md) ![pic](release-notes.md)",
    ],
  ];
  for (const [file, page] of cases) expect(toPage(file)).toBe(page);
});

test("a page in a folder with the synced folder's own name isn't taken for the one outside it", () => {
  const twins = wikiGitLinks(
    [
      { path: "deploy.md", title: "Deploy", slug: "deploy", aliases: [] },
      { path: "wiki/deploy.md", title: "Deploy", slug: "deploy-2", aliases: [] },
    ],
    [],
    "wiki",
  );
  const page = "[[Deploy]] [[deploy-2|Deploy]]";
  const file = twins.write(twins.read(page, "x.md", "wiki"), "x.md", "file");
  expect(file).toBe("[[wiki/deploy|Deploy]] [[wiki/wiki/deploy|Deploy]]");
  expect(twins.write(twins.read(file, "x.md", "file"), "x.md", "wiki")).toBe(page);
  expect(twins.write(twins.read("[a](wiki/deploy.md)", "x.md", "file"), "x.md", "wiki")).toBe("[[deploy-2|a]]");
});

test("each side keeps the links it had, and a new one is written its way", () => {
  const file = "[Ana](../People/ana%20lima.md) and [[release-notes]]";
  const page = toPage(file);
  expect(toFile(`${page}, [[Deploy]]`, file)).toBe(`${file}, [[docs/wiki/Team/deploy|Deploy]]`);
});

test("long runs of marks take no time", () => {
  const started = performance.now();
  for (const run of ["`", "[[", "[a](", "```\n", "[[a|", "](", "---\n", 'a: ["\\', "'"]) {
    const text = run.repeat(200_000 / run.length);
    toFile(text);
    toPage(`---\ntags: ${text}\n---\n`);
    readWikiGitNote(`---\ntitle: ${text}\ntags: [${text}\n---\n${text}`);
  }
  expect(performance.now() - started).toBeLessThan(2_000);
});
