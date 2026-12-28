/** A page a message is about, sent from the browser extension's panel (`meta.pages`, ADR 0341 §1), as its line shows it. */
export interface MessagePage {
  url: string;
  /** What it is about: the element pointed at, the words selected, or the page itself. */
  what: string;
  /** Where that is: the page's title, or its site when the page is the subject. */
  where: string;
  mark: "element" | "selection" | "page";
}

const text = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 200) : "");

/** Only web addresses: what a page wrote reaches a link here. Anything that doesn't read right is left out. */
export function messagePages(meta: Record<string, unknown> | null | undefined): MessagePage[] {
  if (!Array.isArray(meta?.pages)) return [];
  return meta.pages.slice(0, 5).flatMap((raw: unknown): MessagePage[] => {
    if (!raw || typeof raw !== "object") return [];
    const page = raw as Record<string, unknown>;
    const url = typeof page.url === "string" && URL.canParse(page.url) ? new URL(page.url) : null;
    if (!url || !/^https?:$/.test(url.protocol)) return [];
    const title = text(page.title) || url.host;
    const element = text((page.element as { label?: unknown } | undefined)?.label);
    const selection = text(page.selection);
    if (element) return [{ url: url.href, what: element, where: title, mark: "element" }];
    if (selection) return [{ url: url.href, what: selection, where: title, mark: "selection" }];
    return [{ url: url.href, what: title, where: title === url.host ? "" : url.host, mark: "page" }];
  });
}
