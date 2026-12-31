import { expect, test } from "bun:test";
import type { ApiClient, Skill } from "@agenteschat/client";
import { ADA_ID, meWithRole, phone, press, pressable, seedState, show, words } from "../render";
import { message } from "./fixtures";

const { OfferCard } = await import("../../src/features/ai/OfferCard");
const { openedFromCard, routeAgent } = await import("../../src/features/skills/install");

const LINK = "https://github.com/acme/skills/tree/main/release-notes";
const offer = (params: object) =>
  message({
    id: "m1",
    author: { type: "agent", id: ADA_ID },
    meta: { actionCard: { v: 1, kind: "install_skill", params: { why: "It writes release notes", ...params } } },
  });
const zip = { file: "file-1", name: "release notes.zip", skills: ["release-notes"] };

/** A plain member's workspace, with this skill in it. */
function member(skill?: Partial<Skill>) {
  const state = seedState();
  meWithRole(state, []);
  return {
    state,
    server: (api: ApiClient) => {
      api.skills.list = async () => (skill ? [skill as Skill] : []);
    },
  };
}

test.each([
  ["its link", { url: LINK }, LINK, `url=${encodeURIComponent(LINK)}`],
  ["its .zip", zip, "file-1", "file=file-1&name=release%20notes.zip"],
])("a member opens an offered skill by %s, kept for the agent that offered it", async (_, params, source, query) => {
  openedFromCard({ url: "", agentId: "" });
  await show(<OfferCard message={offer(params)} />, member());
  await press("Install");
  expect(phone.opened).toEqual([`/settings/skills/new?${query}&agent=${ADA_ID}`]);
  expect(routeAgent(source, ADA_ID)).toBe(ADA_ID);
  // The card opened this one alone: another link naming the agent turns nothing on for it.
  expect(routeAgent("https://github.com/acme/other", ADA_ID)).toBeUndefined();
});

test.each([
  ["its link", { url: LINK }, { sourceUrl: LINK }],
  ["its .zip", zip, { name: "release-notes" }],
])("already in the workspace by %s: a member reads that, with nothing to install", async (_, params, skill) => {
  await show(<OfferCard message={offer(params)} />, member(skill));
  // The offer as it was, its reason with it: only the button gave way.
  for (const kept of ["Install a skill", "It writes release notes"]) expect(words()).toContain(kept);
  expect(document.querySelector('[aria-label="Installed"]')).toBeTruthy();
  expect(pressable("Install")).toBeNull();
});

/** GitHub connects for the team alone, so a member may only ask. */
const github = message({
  id: "m2",
  author: { type: "agent", id: ADA_ID },
  meta: { actionCard: { v: 1, kind: "connect_app", params: { connector: "github", why: "To open the pull request" } } },
});

test("connected by someone else, a member's card is the title and its check on one line: who may connect it and Ask are gone", async () => {
  const waiting = member();
  waiting.state.connections = [];
  await show(<OfferCard message={github} />, waiting);
  expect(pressable("Ask an admin")).toBeTruthy();
  expect(document.querySelector('[aria-label="Connect GitHub, Connected"]')).toBeNull();

  await show(<OfferCard message={github} />, member());
  expect(document.querySelector('[aria-label="Connect GitHub, Connected"]')).toBeTruthy();
  expect(document.querySelector('[aria-label="Connected"]')).toBeNull();
  // Out of sight and reach, its room stays.
  expect(pressable("Ask an admin")).toBeNull();
  expect(document.querySelector('[aria-hidden="true"]')?.textContent).toContain("Ask an admin");
  expect(words()).toContain("To open the pull request");
});
