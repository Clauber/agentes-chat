import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { AgentComputer, AgentOwnMcp, MailAccount } from "@agenteschat/client";
import { type AgentPageFacts, missingPart, toolServersOn } from "@agenteschat/i18n/agent-page";
import { ptBR } from "@agenteschat/i18n/pt-BR";
import { SETTINGS_MAP, type SettingsMapEntry } from "@agenteschat/i18n/settings-map";
import { cleanup } from "@testing-library/react";
import { leaves } from "../../../packages/i18n/src/tree";
import { ADA_ID, createFakeApi, fakeMailOf, LODI_ID, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, settle } from "./render";

afterEach(cleanup);

const ME = "u-walter";

const words = new Map(leaves(ptBR) as [string, string][]);
/** A row's title as the page writes it, a name in it any name. */
const titled = (key: string) =>
  new RegExp(
    `^${(words.get(key) ?? key)
      .split(/\{\{\s*\w+\s*\}\}/)
      .map(RegExp.escape)
      .join(".+")}$`,
  );

/** Under the same card, but in the dialog one of its rows opens. */
const DIALOGS = new Set(["agentPage.work.brain.planModel", "agentPage.work.brain.context", "newAgent.budget"]);
const CARDS = [undefined, "agent.howWorks", "agentPage.ficha.with", "connectors.title"];
type Named = SettingsMapEntry & { title: string };
/** What the map holds of a tab, by name: the dialogs its rows open aside. */
const placesOf = (tab: string) =>
  SETTINGS_MAP.filter(
    (e): e is Named =>
      e.screen === `agent:${tab}` && Boolean(e.title) && CARDS.includes(e.card) && !DIALOGS.has(e.title as string),
  );

const server = { name: "notes", type: "http" as const, on: true, keys: [], auto: [], missing: [], hidden: [] };
const view: AgentOwnMcp = { on: true, blocked: null, canAdd: true, vaultKeys: [], plan: null, servers: [server] };

const OWNER: AgentPageFacts = {
  rightHand: false,
  details: true,
  manages: true,
  decides: true,
  edits: true,
  mine: false,
  solo: false,
  audiencePicked: false,
  editorsPicked: false,
  managesAgents: true,
  configures: true,
  administers: true,
  addsApps: true,
  givesMailbox: false,
  email: false,
  ai: true,
  held: false,
  picksComputers: true,
  watches: true,
  computer: true,
  toolServers: "none",
  rightHandServers: false,
  calls: false,
  callsPeople: false,
  departments: false,
  usesApi: true,
};

/** Whoever looks holds no permission of the workspace. */
const MEMBER = {
  manages: false,
  decides: false,
  edits: false,
  managesAgents: false,
  configures: false,
  administers: false,
  addsApps: false,
};
const BOX: MailAccount = {
  id: "ma-1",
  ownerUserId: ME,
  provider: "imap",
  via: "imap",
  address: "walter@example.com",
  label: "",
  status: "active",
  lastError: null,
  preset: null,
  createdAt: "2026-07-05T12:00:00Z",
  offActions: [],
  askActions: [],
  aliases: [],
  defaultFrom: null,
  agents: [],
};

/** The names on a tab: its rows' and its buttons'. */
const drawnOn = async (tab: string, id: string, pc: AgentComputer, facts: AgentPageFacts) => {
  cleanup();
  const state = withRightHand(seedState());
  const agent = state.agents.find((a) => a.id === id);
  const org = state.me?.organizations[0];
  if (!agent || !org) throw new Error("no agent");
  Object.assign(agent, { canManage: facts.manages, canEdit: facts.edits });
  if (facts.mine) agent.ownerUserId = ME;
  if (!facts.administers) org.role = "member";
  const api = createFakeApi(state);
  api.sandbox.computer = async () => pc;
  if (facts.givesMailbox) fakeMailOf.get(api)?.accounts.push(BOX);
  await renderApp(`/org/${ORG_ID}/agents/${id}?tab=${tab}`, { api });
  await settle(12);
  return [...document.querySelectorAll(".ac-setrow__title, button")].map((el) => el.textContent ?? "");
};
const has = (drawn: string[], { title }: Named) => drawn.some((d) => titled(title).test(d));

test.each([
  ["the right hand", LODI_ID, null, { rightHand: true }],
  ["an agent on a current computer", ADA_ID, view, {}],
  ["an agent on an old one", ADA_ID, { on: false, blocked: null }, {}],
  ["an agent on none", ADA_ID, null, {}],
  ["its owner, a member", ADA_ID, view, { ...MEMBER, mine: true, decides: true, edits: true }],
  ["who only edits it", ADA_ID, view, { ...MEMBER, edits: true }],
  ["who only reads it", ADA_ID, view, MEMBER],
  ["a member with a mailbox to give it", ADA_ID, view, { ...MEMBER, givesMailbox: true }],
] as [string, string, AgentOwnMcp | null, Partial<AgentPageFacts>][])(
  "%s: the page draws exactly the rows the help gives a path to",
  async (_, id, ownMcp, more) => {
    const target = ownMcp ? { kind: "machine" as const, machineId: "m1", name: "Studio", online: true } : null;
    const pc = { target: target ?? { kind: "none" as const }, ownMcp };
    const facts = { ...OWNER, computer: Boolean(target), toolServers: toolServersOn(pc), ...more };
    // An address of a tab the right hand hasn't opens its first one.
    for (const tab of facts.rightHand ? ["access"] : ["overview", "access"]) {
      const drawn = await drawnOn(tab, id, pc, facts);
      const places = placesOf(tab);
      const rows = places.filter((e) => !e.note);
      expect(rows.length).toBeGreaterThan(0);
      expect(
        rows.map((e) => ({ tab, title: e.title, there: has(drawn, e) })),
        drawn.join(" | "),
      ).toEqual(rows.map((e) => ({ tab, title: e.title, there: missingPart(e, facts) === null })));
      // One that waits for something may be there for nobody; there for who manages the agent and not for this
      // person, it is their right that is missing, and the help has to know.
      const managed = facts.manages ? drawn : await drawnOn(tab, id, pc, { ...OWNER, rightHand: facts.rightHand });
      const waits = places.filter((e) => e.note && (has(managed, e) || has(drawn, e)));
      expect(waits.map((e) => ({ tab, title: e.title, there: has(drawn, e) }))).toEqual(
        waits.map((e) => ({ tab, title: e.title, there: missingPart(e, facts) === null })),
      );
    }
  },
);

test.each([true, false])("the right hand's own tool servers have their row where the help says so: %s", async (has) => {
  const rightHandServers = { computer: "Studio", servers: [{ name: "notes", on: true, waits: null, from: "Ada" }] };
  const state = withRightHand(seedState(has ? { rightHandServers } : {}));
  await renderApp(`/org/${ORG_ID}/agents/${LODI_ID}`, { api: createFakeApi(state) });
  await settle(8);
  const place = SETTINGS_MAP.find((e) => e.screen === "right_hand" && e.title === "agentPage.toolServers.title");
  if (!place) throw new Error("the map has no such row");
  const drawn = [...document.querySelectorAll(".ac-setrow__title")].map((el) => el.textContent ?? "");
  const facts = { ...OWNER, rightHand: true, rightHandServers: has };
  expect(drawn.some((d) => titled("agentPage.toolServers.title").test(d))).toBe(missingPart(place, facts) === null);
  expect(missingPart(place, facts)).toBe(has ? null : "rightHandServers");
});

test("the right hand's tabs are the ones the help knows it has", async () => {
  const tabs = (facts: AgentPageFacts) =>
    [...new Set(SETTINGS_MAP.map((e) => e.screen).filter((s) => s.startsWith("agent:")))]
      .filter((screen) => !missingPart({ screen }, facts))
      .map((screen) => words.get(`agentPage.tabs.${screen.slice("agent:".length)}`));
  await renderApp(`/org/${ORG_ID}/agents/${LODI_ID}`, { api: createFakeApi(withRightHand(seedState())) });
  await settle(8);
  const drawn = [...document.querySelectorAll('[role="tab"]')].map((el) => el.textContent ?? "");
  // Its first one is its settings, `right_hand` on the map.
  expect(drawn.slice(1).sort()).toEqual(tabs({ ...OWNER, rightHand: true }).sort() as string[]);
});
