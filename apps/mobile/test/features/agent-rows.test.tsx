import { describe, expect, test } from "bun:test";
import { type ApiClient, ApiError, type ForeignMailbox, type Member } from "@agenteschat/client";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import {
  ADA_ID,
  asked,
  controls,
  type FakeState,
  meWithRole,
  phone,
  press,
  seedState,
  settle,
  show,
  swipeBack,
  until,
  words,
} from "../render";

const { AgentProfileScreen } = await import("../../src/features/agents/AgentProfileScreen");
const { SetupStepScreen } = await import("../../src/features/agents/setup/SetupStepScreen");

const page = <AgentProfileScreen id={ADA_ID} />;
const ada = (state: FakeState) => state.agents.find((a) => a.id === ADA_ID) as FakeState["agents"][number];

/** The seeded workspace with Rita and Bia in it, and Ada as given. */
function withAda(own: Partial<FakeState["agents"][number]> = {}, state = seedState()) {
  const joao = state.members.find((m) => m.userId === "u-joao") as Member;
  for (const [userId, name] of [
    ["u-rita", "Rita"],
    ["u-bia", "Bia"],
  ] as const)
    state.members.push({ ...joao, userId, name, handle: name.toLowerCase(), roleIds: [], role: "member" });
  Object.assign(ada(state), own);
  return state;
}

/** Only João, Rita and whoever is an admin talk to her. */
const SOME = { mode: "people" as const, userIds: ["u-rita"], roleIds: ["role-admin"] };
const row = (start: string) => controls().find((name) => name.startsWith(start));
const talks = () => row("Who can talk");
const asks = () => row("Approvals");
const saves = (state: FakeState) => asked(state, "agents.update").map(([, , input]) => input);

/** A server that saves an agent only when `letGo`: of several on their way the newest lands first, as it may. */
function held() {
  const waiting: (() => void)[] = [];
  return {
    letGo: () => waiting.pop()?.(),
    server: (api: ApiClient) => {
      const { update } = api.agents;
      api.agents.update = async (...args) => {
        await new Promise<void>((go) => waiting.push(go));
        return update(...args);
      };
    },
  };
}

/** A server that refuses to save an agent. */
const refuses = (api: ApiClient) => {
  api.agents.update = async () => {
    throw new ApiError(403, "forbidden", "No");
  };
};

describe("when an agent asks, on its page", () => {
  test("a level shows as it is picked, a second one right after it too, and the last is the one that stays", async () => {
    const state = withAda();
    const { server, letGo } = held();
    await show(page, { state, server });
    await press(/^Approvals/);
    await press(/^Always ask/);
    expect(asks()).toBe("Approvals, Always ask");
    await press(/^Approvals/);
    await press(/^Never ask/);
    await settle();
    expect([asks(), saves(state)]).toEqual(["Approvals, Never ask", []]);
    for (const saved of [1, 2]) {
      letGo();
      await until(() => expect(saves(state)).toHaveLength(saved));
      await settle();
      expect(asks()).toBe("Approvals, Never ask");
    }
    expect(ada(state).approvalsLevel).toBe("never");
  });

  test("Undo brings the level back at once, before the server says so", async () => {
    const state = withAda();
    const { server, letGo } = held();
    await show(page, { state, server });
    await press(/^Approvals/);
    await press(/^Always ask/);
    letGo();
    await until(() => expect(words()).toContain("Ada now: Always ask."));
    await press("Undo");
    await settle();
    expect(asks()).toBe("Approvals, Only what is risky");
    letGo();
    await until(() => expect(saves(state)).toHaveLength(2));
    await settle();
    expect(asks()).toBe("Approvals, Only what is risky");
  });
});

describe("who may talk to an agent, on its page", () => {
  test("only its owner, picked, shows at once and stays through the save", async () => {
    const state = withAda();
    const { server, letGo } = held();
    await show(page, { state, server });
    expect(talks()).toBe("Who can talk, Everyone in the workspace");
    await press(/^Who can talk/);
    await press("Only the owner");
    await settle();
    expect([talks(), saves(state)]).toEqual(["Who can talk, Only João", []]);
    letGo();
    await until(() => expect(saves(state)).toHaveLength(1));
    await settle();
    expect(talks()).toBe("Who can talk, Only João");
    expect(ada(state).audience?.mode).toBe("owner");
  });

  test("a second choice made while the first is still saving is the one that stays", async () => {
    const state = withAda();
    const { server, letGo } = held();
    await show(page, { state, server });
    await press(/^Who can talk/);
    await press("Only the owner");
    await press(/^Who can talk/);
    await press("Everyone in the workspace");
    for (const saved of [1, 2]) {
      await settle();
      expect(talks()).toBe("Who can talk, Everyone in the workspace");
      letGo();
      await until(() => expect(saves(state)).toHaveLength(saved));
    }
    await settle();
    expect([talks(), ada(state).audience?.mode]).toEqual(["Who can talk, Everyone in the workspace", "everyone"]);
  });

  test("everyone, over some people: Undo brings the same people back", async () => {
    const state = withAda({ audience: SOME });
    await show(page, { state });
    expect(talks()).toBe("Who can talk, Admin, João, and Rita");
    await press(/^Who can talk/);
    await press("Everyone in the workspace");
    await until(() => expect(words()).toContain("Ada answers everyone now."));
    expect(talks()).toBe("Who can talk, Everyone in the workspace");
    await press("Undo");
    await settle();
    expect(talks()).toBe("Who can talk, Admin, João, and Rita");
    expect(ada(state).audience).toMatchObject(SOME);
  });

  test("a save the server refuses, and a no to what everyone would take from it, both keep who it was", async () => {
    await show(page, { state: withAda(), server: refuses });
    await press(/^Who can talk/);
    await press("Only the owner");
    await settle();
    expect(talks()).toBe("Who can talk, Everyone in the workspace");
    expect(words()).toContain("You don't have permission for this.");

    const state = withAda({ audience: SOME });
    const box: ForeignMailbox = {
      accountId: "m1",
      address: "rita@example.com",
      ownerUserId: "u-rita",
      ownerName: "Rita",
    };
    state.mailLoss = { [ADA_ID]: [box] };
    await show(page, { state });
    await press(/^Who can talk/);
    await press("Everyone in the workspace");
    await press("Cancel");
    await settle();
    expect([talks(), saves(state)]).toEqual(["Who can talk, Admin, João, and Rita", []]);
    expect(words()).not.toContain("Ada answers everyone now.");
  });

  test("some people are picked on a screen that opens at that choice; one on a plan opens the whole question", async () => {
    await show(page, { state: withAda() });
    await press(/^Who can talk/);
    await press("Only some people or roles");
    expect(phone.opened).toEqual([
      { pathname: "/agent-step/[id]", params: { id: ADA_ID, step: "who", mode: "people" } },
    ]);
    const state = withAda({ brain: { kind: "claude_code", model: "auto" } as never });
    await show(page, { state });
    await press(/^Who can talk/);
    expect(phone.opened).toEqual([{ pathname: "/agent-step/[id]", params: { id: ADA_ID, step: "who" } }]);
  });

  test("who may not change it reads it, and a list of people one by one", async () => {
    const reader = () => {
      const state = seedState();
      meWithRole(state, ["post", "dm_agents"]);
      return state;
    };
    await show(page, { state: withAda({}, reader()) });
    expect(talks()).toBe("Who can talk, Everyone in the workspace (off)");
    const people = { mode: "people" as const, userIds: ["u-rita", "u-bia", "u-walter"], roleIds: ["role-admin"] };
    await show(page, { state: withAda({ audience: people }, reader()) });
    await press(/^Who can talk/);
    expect(controls()).toEqual(["Close", "Admin (off)", "Rita (off)", "Bia (off)", "Walter (off)"]);
    expect(words()).toContain("João always can, as the owner.");
  });
});

describe("who talks to an agent, on its own screen", () => {
  const who = (mode?: string) => <SetupStepScreen agentId={ADA_ID} step="who" mode={mode} />;
  const chosen = () =>
    [...document.querySelectorAll("[aria-checked=true], [aria-selected=true]")].map((el) =>
      el.getAttribute("aria-label"),
    );

  test("opened from the page at some people, it holds nobody up until something is picked, then asks", async () => {
    await show(who("people"), { state: withAda() });
    expect(controls()).toContain("Rita");
    await swipeBack();
    expect(phone.back).toBe(1);

    const state = withAda();
    await show(who("people"), { state });
    await press("Rita");
    await swipeBack();
    expect(phone.back).toBe(0);
    await press("Cancel");
    await press("Save");
    await settle();
    expect(ada(state).audience).toMatchObject({ mode: "people", userIds: ["u-rita"] });
    // Her checklist is long gone: none of its steps is marked done.
    expect(asked(state, "agents.confirmSetup")).toEqual([]);
    expect(phone.back).toBe(1);
  });

  test("opened with no choice of its own, it stands at the one she has", async () => {
    await show(who(), { state: withAda({ audience: SOME }) });
    expect(chosen()).toEqual(["Only some people or roles", "Admin", "Rita"]);
  });
});

describe("the rest of what is set about an agent", () => {
  /** What stands from "Thinks with" down, in order. */
  const rows = () => {
    const all = controls();
    return all.slice(
      all.findIndex((name) => name.startsWith("Thinks with")),
      all.lastIndexOf("More options"),
    );
  };

  test("who may change its AI opens it from what it thinks with; anyone else reads the model", async () => {
    await show(page, { state: withAda({ ownerUserId: "u-walter" }) });
    await press(/^Thinks with/);
    expect(phone.opened).toHaveLength(1);
    const state = seedState();
    meWithRole(state, ["post", "dm_agents"]);
    await show(page, { state });
    expect(row("Thinks with")).toBe("Thinks with, Claude Sonnet 5.5 (off)");
  });

  test("alone in a personal workspace, being its owner and the one who talks to it isn't said, a list of people is", async () => {
    const alone = (own: Partial<FakeState["agents"][number]>) => {
      const state = seedState();
      Object.assign(state.me?.organizations[0] ?? {}, { mode: "personal" });
      state.members = state.members.filter((m) => m.userId === "u-walter");
      Object.assign(ada(state), { ownerUserId: "u-walter", ...own });
      return state;
    };
    await show(page, { state: alone({}) });
    expect(rows().filter((name) => /^(Who can talk|Owner)/.test(name))).toEqual([]);
    expect(rows()).toContain("Memory");
    await show(page, { state: alone({ audience: { mode: "people", userIds: ["u-old"], roleIds: [] } }) });
    expect(rows().filter((name) => /^(Who can talk|Owner)/.test(name))).toEqual(["Who can talk, Walter"]);
  });

  test("the month says what was done, never counting what failed, and nothing before the first", async () => {
    const drawn = async (month: { runsThisMonth: number; failuresThisMonth: number }) => {
      await show(page, {
        state: withAda(),
        server: (api) => {
          const { detail } = api.agents;
          api.agents.detail = async (...args) => ({ ...(await detail(...args)), ...month });
        },
      });
      return words().match(/([\d,]+)jobs? done/)?.[1];
    };
    expect(await drawn({ runsThisMonth: 42, failuresThisMonth: 2 })).toBe("40");
    expect(await drawn({ runsThisMonth: 3, failuresThisMonth: 3 })).toBeUndefined();
  });

  test("the right hand has its own part, with its memory a row away and no month of its own", async () => {
    const state = seedState();
    withRightHand(state, {});
    await show(<AgentProfileScreen id={LODI_ID} />, { state });
    expect(words()).toContain("How they work");
    expect(row("Approvals")).toBeUndefined();
    expect(words()).not.toMatch(/jobs? done/);
    await press("Memory");
    expect(phone.opened).toEqual([{ pathname: "/agent-view/[id]", params: { id: LODI_ID, v: "memory" } }]);
  });
});
