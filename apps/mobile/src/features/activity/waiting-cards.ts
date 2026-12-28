import type { AppNotification, Approval, NotificationKind } from "@agenteschat/client";
import { asOfNow } from "@agenteschat/client/lib/approval-card";
import { briefQuestion } from "@agenteschat/client/lib/inbox-brief";
import { usageLimitLine } from "@agenteschat/client/lib/person-usage";
import type { TFunction } from "i18next";
import { PAGE_X } from "@/ui/page";
import { dashboardWaitingCard } from "../dashboards/logic";
import { afterName, joinRequestLine, placeOf, waitingCardOf } from "./logic";

/**
 * What waits on you as the inbox's cards: which ones there are, and in what order they stand while you go through them.
 */

/** How many the strip at the top holds. Past them, what waits is read down the page, in its own filter. */
export const STRIP_MOST = 8;

/** One card: a notification, with the request it is about once that is known; or a request nobody told me of. */
export type WaitingOne = { key: string } & (
  | { n: AppNotification; approval?: Approval }
  | { n?: undefined; approval: Approval }
);

const requestKey = (id: string) => `approval:${id}`;

/**
 * The cards of what waits (`activitySections`), in its order. Requests that share a card in the conversation have one
 * notification, and each is a decision of its own: a card for every one still `mine` to decide. One decided or out of
 * time has none, whatever its notification still says; one somebody else decides has its card, which says whose it is.
 * `known`: the requests read so far. One not among them yet is a card that opens it, and keeps its place as it comes.
 */
export function waitingOnes(
  waiting: readonly AppNotification[],
  known: ReadonlyMap<string, Approval>,
  mine: readonly Approval[],
  now = Date.now(),
): WaitingOne[] {
  const ones = new Map<string, WaitingOne>();
  const add = (one: WaitingOne) => {
    if (!ones.has(one.key)) ones.set(one.key, one);
  };
  for (const n of waiting) {
    const id = n.kind === "approval" ? n.source.approvalId : undefined;
    const asked = id ? known.get(id) : undefined;
    if (!id) add({ key: n.id, n });
    else if (!asked) add({ key: requestKey(id), n });
    else {
      const together = mine.filter((a) => a.id === id || (a.messageId && a.messageId === asked.messageId));
      for (const approval of together) add({ key: requestKey(approval.id), n, approval });
      if (together.length === 0 && asOfNow(asked, now).status === "pending")
        add({ key: requestKey(id), n, approval: asked });
    }
  }
  return [...ones.values()];
}

/**
 * What one agent waits on me for, on its own page: the cards of what I was told about it, then its requests I may decide
 * that nobody told me of. `asked`: the screen it asked for help on (a handoff's id), where its computer's card says so
 * already.
 */
export function agentWaitingOnes(
  agentId: string,
  waiting: readonly AppNotification[],
  known: ReadonlyMap<string, Approval>,
  mine: readonly Approval[],
  asked: string | null,
  now = Date.now(),
): WaitingOne[] {
  const about = waiting.filter(
    (n) =>
      (n.source.agentId === agentId || n.actors.some((a) => a.type === "agent" && a.id === agentId)) &&
      !(asked && n.source.handoffId === asked),
  );
  const its = mine.filter((a) => a.agentId === agentId);
  const ones = waitingOnes(about, known, its, now);
  const told = new Set(ones.map((one) => one.key));
  const untold = its
    .map((approval) => ({ key: requestKey(approval.id), approval }))
    .filter(({ key }) => !told.has(key));
  return [...ones, ...untold];
}

/**
 * The cards in the order they stand while they are on screen. Each keeps its place among those already `drawn`: a request
 * that comes as the finger goes down for "Approve" must not take the place under it, so what came since stands after
 * them. One gone from what waits (`next`) stays where it is as long as `stays` gives it back. One with nothing new is
 * the very same card, so it isn't drawn again.
 */
export function steadyCards(
  drawn: readonly WaitingOne[],
  next: readonly WaitingOne[],
  stays: (one: WaitingOne) => WaitingOne | null,
): WaitingOne[] {
  const left = new Map(next.map((one) => [one.key, one]));
  const kept: WaitingOne[] = [];
  for (const was of drawn) {
    const one = left.get(was.key) ?? stays(was);
    if (one) kept.push(one.n === was.n && one.approval === was.approval ? was : one);
    left.delete(was.key);
  }
  return [...kept, ...left.values()];
}

/** How wide a card stands beside others, how much of the page it leaves for the next one to peek in, and a lone one's most. */
const CARD = 330;
const PEEK = 72;
const ALONE = 480;

/** How wide a card of the strip is on a page `page` wide: beside others (`several`), or alone. */
export const stripCardWidth = (page: number, several: boolean): number =>
  several ? Math.min(CARD, page - PEEK) : Math.min(ALONE, page - 2 * PAGE_X);

/** The room a strip keeps while one goes through its cards. */
export interface StripRoom {
  keys: readonly string[];
  /** The least it is tall. */
  least: number;
  /** Whether its cards stand as wide as several do, the next one peeking past the edge. */
  several: boolean;
}

/**
 * A strip's room with the cards it holds now (`keys`), from what it was (`was`; null as it starts, or starts over). One
 * answered and gone, the next one's keys come in right where the finger still is: the strip stays as tall as it was
 * drawn with it (`tall`), and the last of them as wide as it stood beside the others.
 */
export function steadyRoom(was: StripRoom | null, keys: readonly string[], tall: number): StripRoom {
  if (!was) return { keys, least: 0, several: keys.length > 1 };
  const gone = was.keys.some((key) => !keys.includes(key));
  return { keys, least: gone ? Math.max(was.least, tall) : was.least, several: was.several || keys.length > 1 };
}

/** What waits, as its card says it. */
export interface WaitingWords {
  /** Who asks, at the card's head. */
  name: string;
  /** Where it happened, when nothing else on the card says it. */
  place: string;
  /** What it takes, the card's one strong line. */
  title: string;
  /** Why, or what about. */
  why: string;
}

/**
 * The words of a waiting notification that isn't a request read yet: its sentence (`useNoticeTitle`) taken apart where it
 * opens with who asks, so the head says who and the title what they want; a question by its own words, who wants to
 * join by theirs. `name`: whoever leads the card, for a sentence that names nobody first.
 */
export function waitingWords(
  t: TFunction,
  n: AppNotification,
  { parts, names, title: sentence }: { parts: readonly string[]; names: string; title: string },
  name: string,
  locale: string,
): WaitingWords {
  const question = briefQuestion(n, locale);
  const joins = n.kind === "join_request" ? joinRequestLine(t, n) : null;
  const opener = joins ? joins.who : names;
  const [before = "", after = "", ...more] = joins && opener ? joins.text.split(opener) : parts;
  const does = opener && more.length === 0 ? afterName(before, after, locale) : "";
  const who = joins || does ? opener : name;
  const title = question?.title || does || (joins ? joins.text : sentence);
  const why = question ? question.detail : whyOf(t, n);
  const place = placeOf(n);
  return { name: who, title, why, place: [who, title, why].some((part) => part.includes(place)) ? "" : place };
}

function whyOf(t: TFunction, n: AppNotification): string {
  switch (n.kind) {
    // The title is all there is to say.
    case "join_request":
    case "team_watch":
    case "budget_paused":
      return "";
    // The agent's own words. The server's English title of what it would do waits for the request itself.
    case "approval":
      return n.latest.text ?? "";
    case "usage_limit":
      return usageLimitLine(t, n);
    case "talk_request":
      return t("talkAsk.requestSub");
    default: {
      const say = t as unknown as (key: string, values?: Record<string, unknown>) => string;
      return dashboardWaitingCard(n, say)?.title ?? waitingCardOf(n).title;
    }
  }
}

/** What is decided on the screen its card opens, and not only read there. */
const REVIEWED: ReadonlySet<NotificationKind> = new Set<NotificationKind>([
  "approval",
  "join_request",
  "usage_limit",
  "change_request",
  "talk_request",
  "dashboard_proposal",
]);

/** The word on a waiting card's one key, by what it takes. */
export const waitingVerb = (kind: NotificationKind): "answer" | "review" | "open" =>
  kind === "agent_question" ? "answer" : REVIEWED.has(kind) ? "review" : "open";
