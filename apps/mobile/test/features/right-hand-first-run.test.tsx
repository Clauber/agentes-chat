import { expect, test } from "bun:test";
import type { Agent, OrgStanding } from "@agenteschat/client";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { controls, press, seedState, show, words } from "../render";

const { FirstRunCard } = await import("../../src/features/right-hand/FirstRun");
const { SetupStepScreen } = await import("../../src/features/agents/setup/SetupStepScreen");
const { Platform } = await import("react-native");

const NEXT = {
  ios: "The plan's details come by email.",
  android: "Choose one on the web, at agentes.chat.",
};

/** The right hand's checklist on the Cloud, for its owner, on this hold. */
async function onHold(reason: string | null) {
  const setup = { role: null, done: [] };
  const state = withRightHand(seedState(), { setup });
  state.aiStatus = { any: false, agents: [] };
  const org = state.me?.organizations[0];
  if (org && reason) org.standing = { state: "hold", reason } as OrgStanding;
  await show(<FirstRunCard agent={state.agents.find((a) => a.id === LODI_ID) as Agent} channelId="dm-lodi" />, {
    state,
    server: (api) => {
      const { computerSetup } = api.machines;
      api.machines.computerSetup = async (orgId) => ({ ...(await computerSetup(orgId)), mode: "external" });
    },
  });
}

/** What a row offers: its name, off when nothing happens on a press. */
const row = (start: string) => controls().filter((name) => name.startsWith(start));

test.each(["ios", "android"] as const)(
  "waiting for its first plan, on %s it leads with the plan in words only: what comes next, with no way to pay",
  async (os) => {
    const was = Platform.OS;
    try {
      Object.assign(Platform, { OS: os });
      await onHold("payment");
      // The one row there, with nothing to press.
      expect(controls()).toEqual([expect.stringMatching(/^Turn the team on\..*\(off\)$/)]);
      expect(words()).toContain(NEXT[os]);
    } finally {
      Object.assign(Platform, { OS: was });
    }
  },
);

test.each(["unpaid", "ended"])(
  "on any other hold (%s) there is no plan row: the AI's says what waits for it",
  async (reason) => {
    await onHold(reason);
    expect(row("Turn the team on.")).toEqual([]);
    expect(row("A plan signs in on the workspace's computer")).toEqual([expect.stringMatching(/\(off\)$/)]);
    // On an iPhone its owner is told of no email there, and never to wait for whoever runs the workspace: they do.
    expect(words()).not.toContain(NEXT.ios);
    expect(words()).not.toContain("Whoever runs this workspace");
  },
);

test("on no hold it asks for an AI, and says nothing of a plan of ours", async () => {
  await onHold(null);
  expect(row("Connect an AI.")).toEqual([expect.not.stringMatching(/\(off\)$/)]);
  expect(words()).not.toContain("agentes.chat plan");
});

test("About you opened before what is saved could be read: nothing to pick, write or save over it, and a way to ask again", async () => {
  const state = withRightHand(seedState(), { setup: { role: null, done: [] } });
  state.context = "I want help with: Finances.";
  const org = state.me?.organizations[0];
  if (org) org.mode = "personal";
  let down = true;
  await show(<SetupStepScreen agentId={LODI_ID} step="about" />, {
    state,
    server: (api) => {
      const { settings } = api.orgs;
      api.orgs.settings = async (orgId) => {
        if (down) throw new Error("no answer");
        return settings(orgId);
      };
    },
  });
  expect(row("Finances")).toEqual([]);
  expect(row("Save")).toEqual(["Save (off)"]);
  down = false;
  await press("Try again");
  expect(row("Finances")).not.toEqual([]);
  expect(row("Save")).toEqual(["Save"]);
});
