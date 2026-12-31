import { describe, expect, test } from "bun:test";
import type { OrgRole, WikiFolderState, WikiPageSummary } from "../src/api/types";
import { OPEN_WIKI_ACCESS, type WikiAccess } from "../src/lib/wiki";
import {
  cleanFolder,
  folderAccess,
  folderAt,
  pageAccess,
  pagesIn,
  parentFolder,
  searchFolders,
  searchWiki,
  sortPages,
  wikiAccessKind,
  wikiPlaces,
  wikiReach,
} from "../src/lib/wiki-places";

const page = (title: string, folder = "", more: Partial<WikiPageSummary> = {}): WikiPageSummary => ({
  id: title,
  slug: title.toLowerCase(),
  title,
  folder,
  tags: [],
  updatedAt: "2026-12-01T10:00:00.000Z",
  updatedBy: { type: "person", id: "ana" },
  ...more,
});
const only = (...userIds: string[]): WikiAccess => ({ ...OPEN_WIKI_ACCESS, audience: { roleIds: [], userIds } });
const limited = (folder: string, access: WikiAccess): WikiFolderState => ({
  folder,
  made: false,
  access: { folder, ...access },
});

describe("where the wiki's pages are", () => {
  test("a folder made by hand is there with no page, and one with pages counts those of its subfolders", () => {
    const root = wikiPlaces(
      [page("Deploy", "Processos"), page("Rollback", "Processos/Incidentes"), page("Glossário")],
      [{ folder: "Vendas/Propostas", made: true, access: null }, limited("Apagada", only("ana"))],
    );
    const titles = (path: string) => {
      const folder = folderAt(root, path);
      return folder && pagesIn(folder).map((p) => p.title);
    };
    expect(root.folders.map((f) => f.path)).toEqual(["Processos", "Vendas"]);
    expect(titles("Processos")).toEqual(["Deploy", "Rollback"]);
    expect(titles("Vendas/Propostas")).toEqual([]);
    expect(titles("Processos/Outra")).toBeUndefined();
  });

  test("a folder typed with loose spaces and slashes is the folder it names", () => {
    expect(cleanFolder(" Processos / Incidentes  graves/ ")).toBe("Processos/Incidentes graves");
    expect(parentFolder("Processos/Incidentes")).toBe("Processos");
    expect(parentFolder("Processos")).toBe("");
  });

  test("a search ignores accents, puts the titles first and finds folders by their own name", () => {
    const pages = [
      page("Contatos", "", { excerpt: "Quem aprova férias" }),
      page("Férias", "Pessoas"),
      page("Deploy", "Processos"),
    ];
    expect(searchWiki(pages, "ferias").map((p) => p.title)).toEqual(["Férias", "Contatos"]);
    // Kept as "Ata de 05∕12", with the slash a title may hold, and typed with the keyboard's.
    const dated = pages.map((p, i) => (i ? p : { ...p, title: "Ata de 05\u221512" }));
    expect(searchWiki(dated, "05/12").map((p) => p.title)).toEqual(["Ata de 05\u221512"]);
    const tagged = [page("Deploy", "", { tags: ["processo"] }), page("O processo de compra")];
    expect(searchWiki(tagged, "#proc").map((p) => p.title)).toEqual(["Deploy"]);
    expect(searchFolders(wikiPlaces(pages), "pess").map((f) => f.path)).toEqual(["Pessoas"]);
    expect(searchFolders(wikiPlaces(pages), " ")).toEqual([]);
  });

  test("pages sort by their last edit or by name", () => {
    const pages = [page("Beta", "", { updatedAt: "2026-12-03T00:00:00.000Z" }), page("Alfa")];
    expect(sortPages(pages, "recent").map((p) => p.title)).toEqual(["Beta", "Alfa"]);
    expect(sortPages(pages, "name").map((p) => p.title)).toEqual(["Alfa", "Beta"]);
  });
});

describe("who opens a page or a folder", () => {
  const folders = [limited("Financeiro", only("ana")), { folder: "Financeiro/Notas", made: true, access: null }];

  test("a folder with no access of its own has the nearest one over it", () => {
    expect(folderAccess(folders, "Financeiro/Notas")).toEqual({ access: only("ana"), from: "Financeiro" });
    expect(folderAccess(folders, "Financeiro").from).toBeNull();
    expect(folderAccess(folders, "Vendas")).toEqual({ access: OPEN_WIKI_ACCESS, from: "" });
  });

  test("a page says whether its access is its own or its folder's", () => {
    const follows = page("Impostos", "Financeiro/Notas", { ...only("ana"), audienceFolder: "Financeiro" });
    expect(pageAccess(follows, folders)).toEqual({ access: only("ana"), from: "Financeiro" });
    const own = page("Salários", "Financeiro", { ...only("bia"), audienceFolder: null });
    expect(pageAccess(own, folders)).toEqual({ access: only("bia"), from: null });
    expect(pageAccess(page("Metas", "Vendas"), folders)).toEqual({ access: OPEN_WIKI_ACCESS, from: "" });
  });

  test("whoever administers the workspace opens a limited page, named on it or not", () => {
    const roles = [
      { id: "adm", permissions: ["administrator"] },
      { id: "fin", permissions: [] },
    ] as unknown as OrgRole[];
    const members = [
      { userId: "dona", role: "owner" as const, roleIds: [] },
      { userId: "adm", role: "member" as const, roleIds: ["adm"] },
      { userId: "fin", role: "member" as const, roleIds: ["fin"] },
      { userId: "ana", role: "member" as const, roleIds: [] },
      { userId: "bia", role: "member" as const, roleIds: [] },
    ];
    const access: WikiAccess = {
      ...OPEN_WIKI_ACCESS,
      audience: { roleIds: ["fin"], userIds: ["ana"] },
      agentIds: ["ada"],
    };
    const reach = wikiReach(access, { members, roles, agents: [{ id: "ada" }, { id: "atlas" }] });
    expect(reach).toEqual({ people: ["dona", "adm", "fin", "ana"], agents: ["ada"] });
  });

  test("one word for an access: who is kept out weighs more than who edits", () => {
    const some = { roleIds: [], userIds: ["ana"] };
    expect(wikiAccessKind(OPEN_WIKI_ACCESS)).toBe("open");
    expect(wikiAccessKind({ ...OPEN_WIKI_ACCESS, agentEditorIds: [] })).toBe("people");
    expect(wikiAccessKind({ ...OPEN_WIKI_ACCESS, editors: some })).toBe("view");
    expect(wikiAccessKind({ ...OPEN_WIKI_ACCESS, audience: some, editors: some })).toBe("restricted");
  });
});
