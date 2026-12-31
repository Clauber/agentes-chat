import type { WikiPageSummary } from "@agenteschat/client";
import { prefixLines, resolveWikiLink, wikiQuery, wrapSelection } from "@agenteschat/client/lib/wiki";
import type { IconName } from "@/ui/icons.data";
import { suggestPages } from "./logic";

/** What the tools of a Markdown field make of its text (`MarkdownPage`). Pure: the page draws it. */

/** What is chosen in a field, or where its caret is. */
export interface Span {
  start: number;
  end: number;
}

/** A text and what is chosen in it. */
export interface Written extends Span {
  text: string;
}

/** `sample`: the words it marks where none are chosen. */
type Make = (from: Written, sample: string) => Written;
const around =
  (before: string, after = before): Make =>
  ({ text, start, end }, sample) =>
    wrapSelection(text, start, end, before, after, sample);
const ahead =
  (mark: string): Make =>
  ({ text, start, end }) =>
    prefixLines(text, start, end, mark);

/** The marks the wiki and a task's description read, by their names and the words each marks where none are chosen. */
export const MARKS = [
  { icon: "bold", label: "wiki.editor.bold", sample: "wiki.editor.boldText", make: around("**") },
  { icon: "italic", label: "wiki.editor.italic", sample: "wiki.editor.italicText", make: around("_") },
  { icon: "heading", label: "wiki.editor.heading", sample: null, make: ahead("## ") },
  { icon: "bulletList", label: "wiki.editor.list", sample: null, make: ahead("- ") },
  { icon: "checkc", label: "wiki.editor.task", sample: null, make: ahead("- [ ] ") },
  // Nothing between its brackets lists the pages it may lead to.
  { icon: "link", label: "wiki.editor.link", sample: null, make: around("[[", "]]") },
  { icon: "code", label: "wiki.editor.code", sample: "wiki.editor.codeSample", make: around("`") },
] as const satisfies readonly { icon: IconName; label: string; sample: string | null; make: Make }[];

/** A page the link being typed may lead to. `folder`: null for one nobody wrote yet, by the words typed. */
export interface LinkTo {
  key: string;
  title: string;
  folder: string | null;
}

/** As many as leave the text in sight over the keyboard. */
const MOST = 3;
const NONE: LinkTo[] = [];

/**
 * The pages a `[[link]]` being typed right before the caret may lead to, and one still to be written by that name.
 * `self`: the title of the page being written, which leads nowhere from itself.
 */
export function linksFor({ text, start, end }: Written, pages: WikiPageSummary[], self = ""): LinkTo[] {
  const typed = start === end ? wikiQuery(text, start) : null;
  // Past a bar one writes the words it shows.
  if (!typed || typed.query.includes("|")) return NONE;
  const name = typed.query.trim();
  const others = pages.filter((p) => p.title !== self);
  const found = suggestPages(others, name, MOST).map(({ id, title, folder }) => ({ key: id, title, folder }));
  const fresh = name !== "" && !resolveWikiLink(pages, name);
  return fresh ? [...found, { key: "new", title: name, folder: null }] : found.length > 0 ? found : NONE;
}

/** The text with the link being typed made to `title`, and the caret after it. */
export function linked(from: Written, title: string): Written {
  const typed = wikiQuery(from.text, from.start);
  if (!typed) return from;
  const link = `[[${title}]]`;
  const at = typed.start + link.length;
  // The tool writes both ends at once: the end it left goes with what was typed.
  const rest = from.text.slice(from.start).replace(/^\]\]/, "");
  return { text: from.text.slice(0, typed.start) + link + rest, start: at, end: at };
}
