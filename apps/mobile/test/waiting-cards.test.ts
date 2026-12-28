import { expect, test } from "bun:test";
import type { Approval } from "@agenteschat/client";
import {
  agentWaitingOnes,
  steadyCards,
  steadyRoom,
  type WaitingOne,
  waitingOnes,
  waitingWords,
} from "../src/features/activity/waiting-cards";
import { approval, notification, translator } from "./features/fixtures";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const LATER = "2026-12-21T12:00:00Z";
const byId = (list: Approval[]) => new Map(list.map((a) => [a.id, a]));
const asks = (id: string, approvalId: string) => notification({ id, kind: "approval", source: { approvalId } });
const keys = (list: readonly WaitingOne[]) => list.map((one) => one.key);

test("requests that share a card in the conversation are a card each, for those still mine to decide", () => {
  const known = [
    approval({ id: "merge", messageId: "m1", expiresAt: LATER }),
    approval({ id: "deploy", messageId: "m1", expiresAt: LATER }),
    approval({ id: "done", messageId: "m1", status: "approved", expiresAt: LATER }),
    approval({ id: "theirs", messageId: "m2", canDecide: false, expiresAt: LATER }),
    approval({ id: "late", messageId: "m3", expiresAt: "2026-12-20T11:59:00Z" }),
  ];
  const waiting = [asks("n1", "merge"), asks("n2", "theirs"), asks("n3", "late"), notification({ id: "n4" })];
  const cards = waitingOnes(waiting, byId(known), known.slice(0, 2), NOW);
  expect(cards.map((one) => one.approval?.id ?? one.n?.id)).toEqual(["merge", "deploy", "theirs", "n4"]);
});

test("an agent's page holds what that agent waits on me for, also a request nobody told me of", () => {
  const ada = { type: "agent" as const, id: "ada" };
  const mine = [
    approval({ id: "merge", agentId: "ada", expiresAt: LATER }),
    approval({ id: "untold", agentId: "ada", expiresAt: LATER }),
    approval({ id: "other", agentId: "atlas", expiresAt: LATER }),
  ];
  const help = (id: string) =>
    notification({ id, kind: "browser_handoff", actors: [ada], source: { agentId: "ada", handoffId: id } });
  const waiting = [
    asks("n1", "merge"),
    asks("n2", "other"),
    notification({ id: "question", kind: "agent_question", actors: [ada] }),
    notification({ id: "someone" }),
    help("login"),
    help("bank"),
  ].map((n) => (n.id === "n1" ? { ...n, source: { ...n.source, agentId: "ada" } } : n));
  const said = (asked: string | null) =>
    agentWaitingOnes("ada", waiting, byId(mine), mine, asked, NOW).map((one) => one.approval?.id ?? one.n?.id);
  expect(said(null)).toEqual(["merge", "question", "login", "bank", "untold"]);
  // The screen its computer's card already asks for help on is said there, once.
  expect(said("login")).toEqual(["merge", "question", "bank", "untold"]);
});

test("a request read after its notification takes the very same card", () => {
  const waiting = [asks("n1", "merge")];
  const merge = approval({ id: "merge", expiresAt: LATER });
  const before = waitingOnes(waiting, new Map(), [], NOW);
  const after = waitingOnes(waiting, byId([merge]), [merge], NOW);
  expect(before[0]?.approval).toBeUndefined();
  expect(after[0]?.approval).toBe(merge);
  expect(keys(after)).toEqual(keys(before));
});

test("nothing takes the place of a card on screen: what comes stands after it, and one decided keeps its own", () => {
  const one = (key: string): WaitingOne => ({ key, n: notification({ id: key }) });
  const drawn = [one("b"), one("c"), one("d")];
  // "a" just came and leads the list; "c" was decided here, "d" somewhere else.
  const next = [one("a"), one("b")];
  expect(keys(steadyCards(drawn, next, (was) => (was.key === "c" ? was : null)))).toEqual(["b", "c", "a"]);
});

test("answered one by one, the keys of the next card come in where the last ones were", () => {
  const two = steadyRoom(null, ["merge", "deploy"], 0);
  expect(two).toMatchObject({ least: 0, several: true });
  // The taller one goes: the strip stays as tall as it stood, and the one left as wide.
  const last = steadyRoom(two, ["deploy"], 240);
  expect(last).toMatchObject({ least: 240, several: true });
  // What is drawn since, taller or not, and one more that comes don't shrink it.
  expect(steadyRoom(last, ["deploy", "email"], 180)).toMatchObject({ least: 240, several: true });
  // Come back to, it takes its own size again.
  expect(steadyRoom(null, ["deploy"], 240)).toMatchObject({ least: 0, several: false });
});

test("a card says who asks at its head and what they want as its title, each thing once", async () => {
  const t = await translator("en");
  /** A sentence as its row says it, the names where they stand in it. */
  const said = (names: string, ...parts: string[]) => ({ parts, names, title: parts.join(names) });
  const words = (over: Parameters<typeof notification>[0], sentence: ReturnType<typeof said>, name = "") =>
    waitingWords(t, notification(over), sentence, name, "en");

  const secret = {
    id: "n1",
    kind: "secret_request" as const,
    source: { label: "#sales" },
    latest: { title: "Stripe key" },
  };
  expect(words(secret, said("Ada", "", " needs a secret of yours"), "Ada")).toEqual({
    name: "Ada",
    title: "Needs a secret of yours",
    why: "Stripe key",
    place: "#sales",
  });
  // An agent's question leads with its own words, not with "asks".
  const question = { id: "n2", kind: "agent_question" as const, latest: { title: "Which date?", text: "Fri or Sat?" } };
  expect(words(question, said("Ada", "", " asks"), "Ada")).toMatchObject({
    name: "Ada",
    title: "Which date?",
    why: "Fri or Sat?",
  });
  // The agent asked for is in the title already: where it happened doesn't say it again.
  const talk = { id: "n3", kind: "talk_request" as const, source: { label: "Atlas" }, latest: {} };
  expect(words(talk, said("Bruno", "", " wants to talk to Atlas"), "Bruno")).toMatchObject({
    title: "Wants to talk to Atlas",
    place: "",
  });
  // Who wants to join isn't in the workspace yet: the notification says their names.
  const joins = (names: string[], count: number) =>
    words({ id: "n5", kind: "join_request" as const, count, latest: { names } }, said("", "Someone asks to join"));
  expect(joins(["Rita"], 1)).toMatchObject({ name: "Rita", title: "Asks to join" });
  expect(joins(["Rita", "Ana"], 2)).toMatchObject({ name: "Rita and Ana", title: "Ask to join" });
  // A language that joins its words to the name isn't cut there.
  expect(
    words({ ...secret, latest: {} }, said("Ada", "", "があなたのシークレットを必要としています"), "Ada"),
  ).toMatchObject({
    name: "Ada",
    title: "Adaがあなたのシークレットを必要としています",
  });
  // A sentence that doesn't open with who did it stays whole, under the name of who leads the card.
  const stalled = { id: "n4", kind: "team_watch" as const, latest: {} };
  expect(words(stalled, said("", "The report stopped twice"), "Luma")).toMatchObject({
    name: "Luma",
    title: "The report stopped twice",
    why: "",
  });
});

test("a request not read yet says the agent's own why, never the server's English line of what it does", async () => {
  const t = await translator("pt-BR");
  const n = notification({
    id: "n1",
    kind: "approval",
    source: { approvalId: "merge" },
    latest: { title: "Merge PR #42 into main", text: "O cliente espera a correção ainda hoje." },
  });
  const words = waitingWords(
    t,
    n,
    { parts: ["", " pede aprovação"], names: "Ada", title: "Ada pede aprovação" },
    "Ada",
    "pt-BR",
  );
  expect(words).toEqual({
    name: "Ada",
    title: "Pede aprovação",
    why: "O cliente espera a correção ainda hoje.",
    place: "",
  });
});
