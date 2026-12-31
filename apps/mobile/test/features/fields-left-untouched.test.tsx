import { expect, test } from "bun:test";
import { type ApiClient, keys } from "@agenteschat/client";
import { act, fireEvent } from "../../../../packages/ui/node_modules/@testing-library/react";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { asked, field, leavable, ORG_ID, press, seedState, settle, show, type } from "../render";

const { GeneralScreen } = await import("../../src/features/settings/GeneralScreen");
const { RightHandSettingsScreen } = await import("../../src/features/right-hand/SettingsScreen");
const { WebhookCard } = await import("../../src/features/routines/WebhookCard");
const { DeviceDescriptionField } = await import("../../src/features/devices/parts");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");

/*
 * A field that saves as it is left. Changed elsewhere since the screen was drawn, leaving it never puts the old value
 * back; a save that fails keeps what was typed, sent again the next time the field or the screen is left.
 */

const leave = async (name: string) => {
  await act(async () => {
    fireEvent.focus(field(name));
    fireEvent.blur(field(name));
  });
  await settle();
};

test("General: the workspace renamed elsewhere keeps its new name, and a name typed here is sent once", async () => {
  const state = seedState({ context: "Acme runs clinics." });
  const { client } = await show(<GeneralScreen />, { state });
  const org = state.me?.organizations[0];
  if (org) org.name = "Acme Labs";
  state.context = "Acme runs clinics in Lisbon.";
  await act(() => client.invalidateQueries({ queryKey: keys.settings(ORG_ID) }));
  await settle();
  await leave("Name");
  await leave("Workspace context");
  expect(asked(state, "orgs.updateSettings")).toEqual([]);
  await type("Name", "Acme Clinics");
  await leave("Name");
  await leave("Name");
  expect(asked(state, "orgs.updateSettings")).toEqual([[ORG_ID, { name: "Acme Clinics" }]]);
});

test("the right hand's budget: changed elsewhere, the field follows", async () => {
  const state = withRightHand(seedState(), { monthlyBudgetUsd: 10 });
  state.aiStatus = { any: true, agents: [{ agentId: LODI_ID, state: "ready" }] };
  const { client } = await show(<RightHandSettingsScreen />, { state });
  expect(field("Monthly budget").value).toBe("10");
  state.agents = state.agents.map((a) => (a.id === LODI_ID ? { ...a, monthlyBudgetUsd: 25 } : a));
  await act(() => client.invalidateQueries({ queryKey: keys.agents(ORG_ID) }));
  await settle();
  expect(field("Monthly budget").value).toBe("25");
});

/** The workspace's saves fail until `heal()`; held (`hold`), they answer at `answer()`. */
function saves(how: "fail" | "hold") {
  let down = how === "fail";
  let answer = () => {};
  const gate = new Promise<void>((done) => {
    answer = done;
  });
  return {
    heal: () => {
      down = false;
    },
    answer: async () => {
      answer();
      await settle(8);
    },
    server: (api: ApiClient) => {
      const save = api.orgs.updateSettings;
      api.orgs.updateSettings = async (org, patch) => {
        if (down) throw new Error("no answer");
        const saved = await save(org, patch);
        if (how === "hold") await gate;
        return saved;
      };
    },
  };
}

for (const [label, typed, patch] of [
  ["Name", "Acme Labs", { name: "Acme Labs" }],
  ["Workspace context", "Acme runs clinics in Porto.", { context: "Acme runs clinics in Porto." }],
] as const) {
  test(`General, ${label}: a save that failed goes again as the field is left again`, async () => {
    const state = seedState({ context: "Acme runs clinics." });
    const save = saves("fail");
    await show(<GeneralScreen />, { state, server: save.server });
    await type(label, typed);
    await leave(label);
    expect(asked(state, "orgs.updateSettings")).toEqual([]);
    expect(field(label).value).toBe(typed);
    save.heal();
    await leave(label);
    await leave(label);
    expect(asked(state, "orgs.updateSettings")).toEqual([[ORG_ID, patch]]);
  });

  test(`General, ${label}: a save that failed goes again as the screen is left`, async () => {
    const state = seedState({ context: "Acme runs clinics." });
    const save = saves("fail");
    const { place, go } = leavable(<GeneralScreen />);
    await show(place, { state, server: save.server });
    await type(label, typed);
    await leave(label);
    save.heal();
    await go();
    expect(asked(state, "orgs.updateSettings")).toEqual([[ORG_ID, patch]]);
  });
}

test("General: the name's save fails after the context's went out: the name still goes again", async () => {
  const state = seedState({ context: "Acme runs clinics." });
  const save = saves("fail");
  await show(<GeneralScreen />, { state, server: save.server });
  await type("Name", "Acme Labs");
  await type("Workspace context", "Acme runs clinics in Porto.");
  await act(async () => {
    fireEvent.blur(field("Name"));
    fireEvent.blur(field("Workspace context"));
  });
  await settle();
  save.heal();
  await leave("Name");
  await leave("Workspace context");
  expect(asked(state, "orgs.updateSettings").map((args) => args[1])).toEqual([
    { name: "Acme Labs" },
    { context: "Acme runs clinics in Porto." },
  ]);
});

test("General: the context put back as it was while its save is on its way goes too", async () => {
  const state = seedState({ context: "Acme runs clinics." });
  const save = saves("hold");
  await show(<GeneralScreen />, { state, server: save.server });
  await type("Workspace context", "Acme runs clinics in Porto.");
  await leave("Workspace context");
  await type("Workspace context", "Acme runs clinics.");
  await leave("Workspace context");
  await save.answer();
  expect(state.context).toBe("Acme runs clinics.");
  expect(field("Workspace context").value).toBe("Acme runs clinics.");
});

test("the right hand's budget: a save that failed goes again, and put back while a save is on its way it goes too", async () => {
  const state = withRightHand(seedState(), { monthlyBudgetUsd: 10 });
  state.aiStatus = { any: true, agents: [{ agentId: LODI_ID, state: "ready" }] };
  let down = true;
  let answer = () => {};
  const gate = new Promise<void>((done) => {
    answer = done;
  });
  await show(<RightHandSettingsScreen />, {
    state,
    server: (api) => {
      const save = api.agents.update;
      api.agents.update = async (...args) => {
        if (down) throw new Error("no answer");
        const saved = await save(...args);
        await gate;
        return saved;
      };
    },
  });
  await type("Monthly budget", "25");
  await leave("Monthly budget");
  expect(field("Monthly budget").value).toBe("25");
  down = false;
  await leave("Monthly budget");
  await type("Monthly budget", "10");
  await leave("Monthly budget");
  expect(asked(state, "agents.update").map((args) => args[2])).toEqual([
    { monthlyBudgetUsd: 25 },
    { monthlyBudgetUsd: 10 },
  ]);
  answer();
  await settle(8);
  expect(field("Monthly budget").value).toBe("10");
});

test("a webhook's grouping path: a save that failed keeps what was typed, sent again as the field is left", async () => {
  const state = seedState();
  const { api } = await show(null, { state });
  const routine = await api.routines.create(ORG_ID, {
    name: "Paid orders",
    agentId: state.agents[0]?.id ?? "",
    prompt: "Check the order.",
    target: { type: "dm" },
    trigger: { type: "webhook" },
  });
  const sent: unknown[] = [];
  await show(
    <SheetHostProvider>
      <WebhookCard routine={routine} runs={[]} />
    </SheetHostProvider>,
    {
      state,
      server: (server) => {
        server.routines = {
          ...api.routines,
          update: async (_org, _id, patch) => {
            sent.push(patch.trigger);
            throw new Error("no answer");
          },
        };
      },
    },
  );
  await press("More options");
  await type("Group calls by", "data.order.id");
  await leave("Group calls by");
  expect(field("Group calls by").value).toBe("data.order.id");
  await leave("Group calls by");
  const patch = { type: "webhook", groupBy: "data.order.id" };
  expect(sent).toEqual([patch, patch]);
});

test("a device's description: a save that failed keeps what was typed, sent again as the field is left", async () => {
  const sent: string[] = [];
  await show(
    <DeviceDescriptionField
      description="The build Mac"
      mayManage
      onSave={(description, done) => {
        sent.push(description);
        done.onError(new Error("no answer"));
      }}
    />,
  );
  await type("Description", "The build Mac for the phone app");
  await leave("Description");
  expect(field("Description").value).toBe("The build Mac for the phone app");
  await leave("Description");
  expect(sent).toEqual(["The build Mac for the phone app", "The build Mac for the phone app"]);
});
