import { beforeEach, expect, mock, test } from "bun:test";
import type { ApiClient, CarRow } from "@agenteschat/client";
import type { CallName } from "../../src/features/calls/system-call";

/** "Call Iris on agentes", said to Siri (ADR 0356): the phone's leave for it, and the names the app leaves. */

let allowed: boolean | null = null;
let answers = true;
let left: CallName[][] = [];
const native = {
  on: true,
  siri: () => allowed,
  askSiri: async () => {
    allowed = answers;
    return answers;
  },
  names: async (people: CallName[]) => void left.push(people),
  addListener: () => ({ remove: () => undefined }),
};
// Before anything of the app's is loaded: whether the phone has them is read once.
await import("../native");
const expo = { ...(await import("expo")) };
mock.module("expo", () => ({
  ...expo,
  requireOptionalNativeModule: (name: string) =>
    name === "SystemCalls" ? native : (expo.requireOptionalNativeModule as (name: string) => unknown)(name),
}));
const { ORG_ID, phone, press, pressable, seedState, show } = await import("../render");
const { forgetNames, useSiriNames } = await import("../../src/features/calls/siri");
const { MeScreen } = await import("../../src/features/me/MeScreen");
const { placeKey, rememberAccount, serverUrl } = await import("../../src/lib/server");

const me = seedState().me?.user.id ?? "";
const row = (kind: CarRow["kind"], whoId: string | null, name: string, channelId: string | null = null): CarRow => ({
  kind,
  orgId: ORG_ID,
  orgName: "Acme",
  channelId,
  whoId,
  name,
});
let asked = 0;
const server = (api: ApiClient) => {
  api.car = {
    heard: async () => undefined,
    everyone: async () => {
      asked++;
      return {
        agents: [row("agent", "a-iris", "Iris", "dm-iris"), row("agent", "a-otto", "Otto")],
        people: [row("person", "u-rita", "Rita Alves")],
      };
    },
  };
};
const Names = () => {
  useSiriNames();
  return null;
};

beforeEach(() => {
  allowed = null;
  answers = true;
  left = [];
  asked = 0;
  rememberAccount(placeKey(), { id: me, name: "Walter", email: "walter@example.com" });
});

const isOn = () => pressable("Call with Siri")?.getAttribute("aria-checked");

test("the phone asks for Siri the first time its switch is pressed, and from then on its settings answer", async () => {
  await show(<MeScreen />);
  expect(isOn()).toBe("false");
  await press("Call with Siri");
  expect([allowed, phone.links]).toEqual([true, []]);
  await show(<MeScreen />);
  expect(isOn()).toBe("true");
  await press("Call with Siri");
  expect(phone.links).toEqual(["settings"]);
});

test("with their leave, Siri has everyone they can call by name and where each call goes; signed out, nobody", async () => {
  await show(<Names />, { server });
  expect([asked, left]).toEqual([0, []]);
  allowed = true;
  await show(<Names />, { server });
  const at = { server: serverUrl(), user: me, orgId: ORG_ID };
  expect(left).toEqual([
    [
      { id: "a-iris", name: "Iris", org: "Acme", target: { ...at, channelId: "dm-iris" } },
      // No conversation with them yet: calling opens it.
      { id: "a-otto", name: "Otto", org: "Acme", target: { ...at, agentId: "a-otto" } },
      { id: "u-rita", name: "Rita Alves", org: "Acme", target: { ...at, userId: "u-rita" } },
    ],
  ]);
  forgetNames("https://other.example.com");
  expect(left).toHaveLength(1);
  forgetNames(placeKey());
  expect(left.at(-1)).toEqual([]);
});
