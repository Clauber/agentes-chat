import { describe, expect, test } from "bun:test";
import type { ApiClient } from "@agenteschat/client";
import { hearRelay, type RelayDone } from "@agenteschat/client/lib/relay";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  type FakeState,
  meWithRole,
  ORG_ID,
  phone,
  press,
  pressable,
  seedState,
  show,
  tell,
  type,
  until,
  words,
} from "../render";

const { ServicePage } = await import("../../src/features/connectors/ServicePage");
const { ComputerHandoffScreen } = await import("../../src/features/connectors/ComputerHandoff");
const { ConnectFormScreen } = await import("../../src/features/connectors/ConnectForm");
const { WhoPickScreen, WhoScreen } = await import("../../src/features/connectors/Access");
const { ConnectionScreen } = await import("../../src/features/connectors/ConnectionScreen");

type Request = Parameters<ApiClient["customConnectors"]["connect"]>[1];

/** A service's page, and what its Connect sent when it is a server by address. */
async function page(
  id: string,
  state: FakeState = seedState(),
  personal = false,
  installs = true,
  also?: (api: ApiClient) => void,
) {
  const sent: Request[] = [];
  await show(<ServicePage id={id} personal={personal} />, {
    state,
    server: (api) => {
      const { info } = api.githubApp;
      api.githubApp.info = async (org) => ({ ...(await info(org)), installable: installs });
      also?.(api);
      const { connect } = api.customConnectors;
      api.customConnectors = {
        ...api.customConnectors,
        connect: async (org, request) => {
          sent.push(request);
          return connect(org, { ...request, apiKey: "made-up-key" });
        },
      };
    },
  });
  return { sent, others: state.agents.filter((a) => a.id !== ADA_ID).map((a) => a.id) };
}
const WHO = "Who uses it";
const wentToPick = () => phone.opened.some((to) => String(to).includes("who-pick"));

describe("who uses an app, before it is connected", () => {
  test("the agents left on its page are the ones it connects for, and nothing asks again", async () => {
    const { sent, others } = await page("stripe");
    await press(WHO);
    expect(controls()).not.toContain("Done");
    await press("Ada");
    await press("Close");
    expect(words()).not.toContain("Every agent");
    await press("Connect");
    expect(sent).toMatchObject([{ initialAgentIds: others }]);
    await until(() => expect(words()).toMatch(/can use it/));
    expect(wentToPick()).toBe(false);
  });

  test("a server from before the pick offers nobody to choose, and it is asked at the end", async () => {
    const { sent } = await page("stripe", { ...seedState(), authConfig: { askedMeansApproved: undefined } });
    expect(pressable(WHO)).toBeNull();
    await press("Connect");
    expect(sent[0]).not.toHaveProperty("initialAgentIds");
    await until(() => expect(wentToPick()).toBe(true));
  });

  test("nobody taken off, it connects for every agent and asks at its end, as before", async () => {
    const { sent } = await page("stripe");
    await press(WHO);
    await press("Ada");
    await press("Ada");
    await press("Close");
    await press("Connect");
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("initialAgentIds");
    await until(() => expect(wentToPick()).toBe(true));
  });

  test("a sign-in page takes the pick with it, nobody included", async () => {
    const state = seedState({ connections: [] });
    await page("github", state, false, false);
    await press(WHO);
    await press("Select all");
    await press("Close");
    await press("Connect");
    expect(asked(state, "connectors.startOAuth")[0]?.at(-1)).toMatchObject({ initialAgentIds: [] });
  });

  test("handed to a computer it keeps the pick: connected there, the phone says who can use it and asks nothing", async () => {
    const start = async () => ({
      authorizeUrl: "https://provider.example.com/a?state=s",
      via: "computer",
      pendingId: "p1",
    });
    await page("github", seedState({ connections: [] }), false, false, (api) => {
      api.connectors.startOAuth = start as never;
    });
    await press(WHO);
    await press("Ada");
    await press("Close");
    await press("Connect");
    expect(phone.opened.join()).toContain("/connectors/computer?pending=p1");
    await show([
      <ServicePage key="under" id="github" personal={false} />,
      <ComputerHandoffScreen key="over" pendingId="p1" name="GitHub" service="github" />,
    ]);
    await tell(() =>
      hearRelay({
        type: "connector.relay.done",
        pendingId: "p1",
        connectionId: "conn-gh",
        outcome: "connected",
      } as RelayDone),
    );
    await until(() => expect(words()).toMatch(/Atlas can use it/));
    expect(wentToPick()).toBe(false);
  });

  test("GitHub's own app, installed on GitHub, asks at its end alone", async () => {
    await page("github", seedState({ connections: [] }));
    expect(pressable(new RegExp(`^${WHO}`))).toBeNull();
  });

  test.each([
    ["some", ["Ada"]],
    ["nobody", ["Select all"]],
  ])("the form where a key is typed keeps the pick (%s), and the key connects for them alone", async (_, off) => {
    const state = seedState();
    const { others } = await page("sentry", state);
    await press(WHO);
    for (const name of off) await press(name);
    await press("Close");
    await press("Advanced settings");
    const { searchParams } = new URL(String(phone.opened.at(-1)), "https://app.example.com");
    await show(<ConnectFormScreen params={Object.fromEntries(searchParams)} />, { state });
    await type(/ key$/, "made-up-key");
    await press("Connect");
    const given = off[0] === "Select all" ? [] : others;
    expect(asked(state, "connectors.connectWithKey").at(-1)?.at(-1)).toMatchObject({ initialAgentIds: given });
  });

  test("connected, the form stays as it was sent until it leaves", async () => {
    let answer = () => {};
    const waits = new Promise<void>((resolve) => (answer = resolve));
    const state = seedState();
    await show(<ConnectFormScreen params={{ def: "sentry", giveTo: ATLAS_ID }} />, {
      state,
      server: (api) => {
        const { list } = api.routines;
        api.routines.list = async (...at) => {
          await waits;
          return list(...at);
        };
      },
    });
    await type(/ key$/, "made-up-key");
    await press("Connect");
    await until(() => expect(state.connections.some((c) => c.connector === "sentry")).toBe(true));
    await tell(() => {});
    expect(words()).not.toContain("Replaces");
    expect(pressable("Connect")).toBeNull();
    expect(phone.back).toBe(0);
    await tell(() => answer());
    await until(() => expect(phone.back).toBe(1));
  });

  test("an app that can't be connected yet has nobody to choose", async () => {
    await page("stripe", seedState(), false, true, (api) => {
      const { catalog } = api.connectors;
      api.connectors.catalog = async () => {
        const list = await catalog();
        return { ...list, connectors: list.connectors.map((c) => (c.id === "stripe" ? { ...c, soon: true } : c)) };
      };
    });
    expect(words()).toContain(WHO);
    expect(pressable(new RegExp(`^${WHO}`))).toBeNull();
  });

  test("a member's own connection has nobody to choose", async () => {
    const state = seedState();
    meWithRole(state, []);
    for (const role of state.roles ?? []) role.permissions = role.permissions.filter((p) => p !== "manage_connectors");
    await page("stripe", state, true);
    expect(pressable(new RegExp(`^${WHO}`))).toBeNull();
  });
});

test("one level for every agent picked on a connection, from the row over theirs", async () => {
  const none = { all: false, connectors: {}, scopes: [], tools: { allow: [], deny: [] } };
  await show(<WhoScreen connectionId="conn-gh" />, {
    server: (api) => {
      void api.access.set(ORG_ID, ADA_ID, { ...none, connectors: { "conn-gh": true } });
      void api.access.set(ORG_ID, ATLAS_ID, {
        ...none,
        scopes: [{ connectionId: "conn-gh", scope: "github:repo.read" }],
      });
    },
  });
  expect(controls()).toEqual(expect.arrayContaining(["All, Mixed"]));
  await press("All");
  await press("Read");
  await until(() => expect(controls()).toContain("All, Read"));
  expect(controls().filter((name) => /^(Ada|Atlas).*Read$/.test(name))).toHaveLength(2);
});

test("who may use an app: everyone as it connects, closed there to whoever closes it, a role and a person, and its screen says so", async () => {
  const state = seedState();
  await show(<WhoPickScreen connectionId="conn-gh" fresh />, { state });
  expect(controls()).toContain("People with access, Everyone");
  await press(/^People with access/);
  await press(/^People with access/);
  await press("Restricted access");
  await press("Add a person or a role");
  await press(/^Admin/);
  await press(/^João/);
  await press("Back");
  await press("Save");
  expect(asked(state, "connectors.setAudience")).toEqual([
    [ORG_ID, "conn-gh", { everyone: false, roleIds: ["role-admin"], userIds: ["u-walter", "u-joao"] }],
  ]);
  await until(() => expect(controls()).toContain("People with access, Admin, Walter, and João"));
  await show(<ConnectionScreen id="conn-gh" />, { state });
  expect(controls()).toContain("People with access, Admin, Walter, and João");
});
