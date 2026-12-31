import { describe, expect, test } from "bun:test";
import type { WikiPageSummary } from "@agenteschat/client";
import { linked, linksFor, MARKS, type Written } from "../../src/features/wiki/marks";

/** A text with what is chosen in it between « and », or with the caret where « stands alone. */
function written(marked: string): Written {
  const start = marked.indexOf("«");
  const text = marked.replace("«", "").replace("»", "");
  const end = marked.includes("»") ? marked.indexOf("»") - 1 : start;
  return { text, start, end };
}
const shown = ({ text, start, end }: Written) =>
  `${text.slice(0, start)}«${text.slice(start, end)}${end > start ? "»" : ""}${text.slice(end)}`;

describe("the [[link]] being typed", () => {
  const page = (title: string, folder = ""): WikiPageSummary => ({
    id: title,
    slug: title.toLowerCase().replace(/\s+/g, "-"),
    title,
    folder,
    tags: [],
    updatedAt: "2026-10-01T10:00:00.000Z",
    updatedBy: { type: "person", id: "u1" },
  });
  const pages = [page("Deploy", "Engenharia"), page("Devoluções", "Atendimento"), page("Onboarding"), page("Trocas")];
  const offered = (marked: string, self?: string) => linksFor(written(marked), pages, self).map((l) => l.title);

  test("lists the pages it may lead to, and one still to be written where none has that name", () => {
    expect(offered("Veja [[de«")).toEqual(["Deploy", "Devoluções", "de"]);
    expect(offered("Veja [[deploy«")).toEqual(["Deploy"]);
    expect(linksFor(written("[[Plano de férias«"), pages)).toEqual([
      { key: "new", title: "Plano de férias", folder: null },
    ]);
  });

  test("lists nothing once it is closed, away from it, over chosen words, or while its own words are typed", () => {
    expect(offered("Veja [[Deploy]] «")).toEqual([]);
    expect(offered("Veja« [[Dep")).toEqual([]);
    expect(offered("Veja [[«Dep»")).toEqual([]);
    expect(offered("Veja [[Deploy|como sub«")).toEqual([]);
  });

  test("the page being written isn't offered to itself", () => {
    expect(offered("[[De«", "Deploy")).toEqual(["Devoluções", "De"]);
  });

  test("the tool lists pages at once, and the one picked closes the link with no bracket left over", () => {
    const tool = MARKS.find((mark) => mark.icon === "link");
    const opened = tool?.make(written("Veja « antes"), "") ?? written("«");
    expect(linksFor(opened, pages).length).toBeGreaterThan(0);
    expect(shown(linked(opened, "Deploy"))).toBe("Veja [[Deploy]]« antes");
    // Typed by hand, nothing closes it yet.
    expect(shown(linked(written("Veja [[dep« antes"), "Deploy"))).toBe("Veja [[Deploy]]« antes");
  });
});
