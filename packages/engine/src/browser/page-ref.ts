import { browserSite, PAGE_LIMITS, type PageRef } from "@agenteschat/adapters/browser-device";
import { cutText, escapeRegExp, pgSafeText } from "../format";
import { redactCredentials } from "../tool-detail";
import { untrustedBlock } from "../untrusted";

const plain = (value: unknown, max: number) =>
  typeof value === "string" ? cutText(pgSafeText(value).replace(/\s+/g, " ").trim(), max) : "";
/** Keeps line breaks: a selected paragraph or an element's markup reads as it was. */
const block = (value: unknown, max: number) =>
  typeof value === "string" ? cutText(pgSafeText(value).trim(), max) : "";

/**
 * What a page of the app's own says, without what a screen that forgot its mark would give away (ADR 0341): a credential,
 * and an address of the app that isn't a workspace's page. Such a one may be a key itself, as an invitation's is.
 */
const withoutKeys = ({ host, origin }: URL) => {
  const address = new RegExp(`(?:https?://)?${escapeRegExp(host)}/(?!org/)[^\\s"'<>]+`, "gi");
  return (said: unknown) => (typeof said === "string" ? redactCredentials(said).replace(address, origin) : said);
};

function pageRef(raw: unknown): PageRef | null {
  if (!raw || typeof raw !== "object") return null;
  const { url, title, tab, selection, element, shows } = raw as Record<string, unknown>;
  const site = typeof url === "string" ? browserSite(url) : null;
  if (!site) return null;
  const isApp = typeof shows === "string";
  const safe = isApp ? withoutKeys(site) : (said: unknown) => said;
  const words = block(safe(selection), PAGE_LIMITS.selection);
  const mark = element && typeof element === "object" ? (element as Record<string, unknown>) : null;
  const html = block(safe(mark?.html), PAGE_LIMITS.html);
  return {
    url: site.href,
    title: plain(title, PAGE_LIMITS.title) || site.host,
    ...(typeof tab === "string" && /^[a-z0-9-]{1,64}$/i.test(tab) ? { tab } : {}),
    ...(words ? { selection: words } : {}),
    ...(html ? { element: { label: plain(safe(mark?.label), PAGE_LIMITS.title), html } } : {}),
    ...(isApp ? { shows: block(safe(shows), PAGE_LIMITS.shows) } : {}),
  };
}

/** The pages a person sent with a message from the panel, read as input: at most `PAGE_LIMITS.pages`, bad ones out. */
export const cleanPages = (raw: unknown): PageRef[] =>
  Array.isArray(raw)
    ? raw
        .slice(0, PAGE_LIMITS.pages)
        .map(pageRef)
        .filter((p) => p !== null)
    : [];

/** The page of the app's own it was sent from beside, which no agent is let into (ADR 0341 §5). */
export const appPageOf = (meta: Record<string, unknown> | null | undefined): PageRef | undefined =>
  cleanPages(meta?.pages).find((p) => p.shows !== undefined);

/** Sent from beside a site: the person's browser is where the work is. */
export const sentBesideSite = (meta: Record<string, unknown> | null | undefined): boolean =>
  cleanPages(meta?.pages).some((p) => p.shows === undefined);

/** Sent from beside a page the agent may work in: a tab shared with it, and not only words asked for (`draftLine`). */
export const sentBesidePage = (meta: Record<string, unknown> | null | undefined): boolean =>
  meta?.draft !== true && cleanPages(meta?.pages).some((p) => p.tab);

interface Mate {
  name: string;
  role: string;
  /** Its piece of the request, in the person's words, and where on the page it begins (`divideRequest`). */
  part: string;
  at: string;
}
const mate = (raw: unknown): Mate => {
  const { name, role, part, at } = (raw ?? {}) as Record<string, unknown>;
  return { name: plain(name, 80), role: plain(role, 120), part: plain(part, 4_000), at: plain(at, 160) };
};
const called = ({ name, role }: Mate) => `${name}${role ? ` (${role})` : ""}`;
/** The others the same request went to (`meta.team`), and what of it is this agent's (`meta.own`). */
function sharedWith(meta: Record<string, unknown> | null | undefined) {
  const team = Array.isArray(meta?.team) ? meta.team.map(mate) : [];
  return { team, own: mate(meta?.own), names: team.map(called).join(", ") };
}

/** Its place among all the same request went to, counted alike in each one's conversation, and how many they are. */
export function placeOf(
  agentId: string,
  meta: Record<string, unknown> | null | undefined,
): [place: number, of: number] {
  const others = Array.isArray(meta?.team)
    ? meta.team.map((one) => one?.id).filter((id) => typeof id === "string")
    : [];
  const all = [...new Set([agentId, ...others])].sort();
  return [all.indexOf(agentId), all.length];
}

/** Its piece of a request several agents got at once, in the person's words; none when nothing of it is its own by name. */
export const pieceOf = (meta: Record<string, unknown> | null | undefined): string | undefined =>
  sharedWith(meta).own.part || undefined;

/**
 * The same request as the check of a turn's end reads it, with this agent's own part first: read as the whole, an agent
 * that did its part is one that stopped midway, and is sent back for what a colleague is doing.
 */
export function ownPartOf(request: string, meta: Record<string, unknown> | null | undefined): string {
  const { own, names } = sharedWith(meta);
  if (!names) return request;
  const its = own.part.slice(0, 600) || "the piece it took";
  return `One part of a request sent to several agents at once: ${its}\nIt was asked to answer for that part alone, in one line with the result. The other parts are done and told by ${names}, and what they all do together at the end needs no word of it. The whole request, as background: ${request}`;
}

/** What every agent of one request is told, whoever settled its piece. */
const TOGETHER = `When something of yours matters to a colleague's, tell them with say, their name first, in a few words and at the place it is about. Where yours needs what one of them makes first, do what doesn't need it, then write wait and their name and go on in the same call. Where one of them needs yours first, do that before the rest and tell them the moment it is there, as in say Ana: the first scene is in. The last line's wait ends once everybody's piece is in, and shows you the whole: in one more call, make yours fit it and do your part of what they asked for once the pieces are in. When the whole still lacks a piece nobody has, take that one too, as a new part: with no place of its own on the page, it goes where the page has room for it. Never clear or start anew what you all share: their work is in it. Exporting, publishing or sending is the person's, unless they asked for it. Go for the finished result a professional would hand over, and use only facts the person or the page gives: no made-up address, price, date or name. Answer for your part alone, in the person's language and in one line of at most 20 words that says the result: they read all of you side by side, and the page itself shows the details. Leave out what the others did, how you did it and what you didn't try.`;

/**
 * One request the person sent to several agents at once from the panel (`meta.team`, ADR 0341 §7), each in their own
 * conversation: without this line all of them would do all of it.
 */
export function teamLine(meta: Record<string, unknown> | null | undefined): string {
  const { team, own, names } = sharedWith(meta);
  if (!names) return "";
  const sent = `the person sent this same request, at the same time, to you and to ${names}, each in their own conversation.`;
  const takes = `Your first call is # and the name of that piece alone, in at most four words of the person's language, then the lines that do all of it, from opening its place to its last detail, and wait team as its last line. The browser tells you at once if a colleague has that piece, and what each of them is on.`;
  const divided = own.part || team.some(({ part }) => part);
  if (!divided)
    return `\n(${sent} You all start now, and nobody divides the work for you: the finished result needs several pieces, from its beginning to its end. Take one piece, the one that fits what you do, that you can do without waiting for a colleague's, and leave the others theirs: never two joined together. ${takes} ${TOGETHER})`;
  const has = ({ part }: Mate) => part || "none by name";
  const list = [`- you: ${has(own)}`, ...team.map((one) => `- ${called(one)}: ${has(one)}`)];
  const yours = own.part
    ? "Your first call does your whole piece, from opening its place to its last detail: its first line is your first action, and its last one is wait team."
    : `None of it is yours by name: take the piece that fits what you do and nobody above has. ${takes}`;
  return `\n(${sent} Who does what is settled, in the person's own words:\n${list.join("\n")}\nWhat the request says of the whole, as its size, its key or its style, goes for every piece, and two with the same one do it together. You all start now. ${yours} Leave the others theirs. ${TOGETHER})`;
}

/**
 * Asked for with Answer beside words they selected (`meta.draft`): the panel puts the block in the field in front. In a
 * page of the app's own the person puts it there: what is sent from there is their own words.
 */
export function draftLine(meta: Record<string, unknown> | null | undefined): string {
  if (meta?.draft !== true) return "";
  const how = appPageOf(meta)
    ? "they copy your words there themselves,"
    : "their browser puts your words there for them";
  return `\n(they are writing in a field of that page, and ${how} to check and send. Give the text they would send, ready to go and in the language of the page, alone in one \`\`\`text block. Before it, at most one short line for them. Don't fill the field or send anything yourself.)`;
}

/** What an agent is told of a page of the app's own, which it sees as it was and never touches (ADR 0341 §5). */
const inTheApp = (shows: string) =>
  `a page of agentes.chat itself, the app you both are in. Only people click and write there, so no tab of it is shared with you, and none is needed: ${
    shows
      ? "what they had in sight as they sent this is below, and it is what they mean by this page, this tab or here"
      : "it didn't answer as they sent this, so when you need what it shows, ask them for a picture of it, which the + of their message box takes"
  }. What is to be done there, do with a tool of yours that does the same, or tell them where to click by the words on it. Its address says which conversation, task or file it is, for your tools to open whole`;

/**
 * The pages a message is about (`meta.pages`, ADR 0341 §1), under it in the agent's context. Everything a page wrote
 * (its title, the selected words, the markup) is outside text. The person's request is the message alone. The tool goes
 * unnamed: a computer's CLI has it under a longer name, and an agent told to start with the call has called it by ours.
 * `past`: they sent others since, so what a page of the app showed then is left out.
 */
export function pagesLine(meta: Record<string, unknown> | null | undefined, past = false): string {
  const pages = cleanPages(meta?.pages);
  if (!pages.length) return "";
  const tabs = pages.flatMap((p) => (p.tab ? [p.tab] : [])).join(", ");
  const app = past ? undefined : appPageOf(meta);
  const open = app
    ? `${pages.length > 1 ? ". One of them is" : ","} ${inTheApp(app.shows ?? "")}${tabs && `. Of the others you have tab ${tabs}: what can be done there do there, in that tab`}`
    : tabs &&
      `, shared with you as tab ${tabs}. They have it in front and mean it even when they don't say so: read it first, unless this turn already gives you the page, and what can be done there do there, in that tab, not in words. They watch it happen: start with the call itself, and write nothing before it. Answer in words alone when words are what they want`;
  const said = pages.map((p) =>
    [
      `address: ${p.url}`,
      `title: ${p.title}`,
      p.selection && `the words selected there:\n${p.selection}`,
      p.element && `the element they pointed at (${p.element.label}):\n${p.element.html}`,
      !past && p.shows && `in sight there:\n${p.shows}`,
    ]
      .filter(Boolean)
      .join("\n"),
  );
  const { team, own } = sharedWith(meta);
  const begin = [{ ...own, name: "you" }, ...team].filter(({ at }) => at).map(({ name, at }) => `- ${name}: ${at}`);
  if (begin.length) said.push(`where on it each of you begins, as it names that:\n${begin.join("\n")}`);
  const what = pages.length === 1 ? "the page" : `the ${pages.length} pages`;
  return `\n(sent from beside ${what} open in their browser${open})\n${untrustedBlock("the person's open page", said.join("\n\n"), PAGE_LIMITS.context)}`;
}
