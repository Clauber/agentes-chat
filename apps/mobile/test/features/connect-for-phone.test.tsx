import { expect, test } from "bun:test";
import { type ComputerDevice, type DevicesList, keys } from "@agenteschat/client";
import { fakeDevicesOf } from "../../../web/test/fake-api";
import { acmeDevices, acmeState, IMAC, MAC } from "../../../web/test/fixtures/devices";
import { ORG_ID, phone, press, pressable, Stacked, show, tell, until, words } from "../render";

const { guideHost } = await import("../../src/features/devices/logic");
const { IphoneSetupScreen } = await import("../../src/features/devices/IphoneSetupScreen");
const { default: ConnectRoute } = await import("../../app/(app)/(main)/settings/devices/connect");

const GUIDE = "/settings/devices/iphone-setup";
const only = (os?: string) => {
  const list = acmeDevices();
  const devices = os ? list.devices.filter((d) => d.id === MAC).map((d) => ({ ...d, os, phones: [] })) : [];
  return { ...list, devices };
};

/** What the server lists from now on, on the screens `guide` opened. */
let now: (list: DevicesList) => Promise<unknown>;

/** The iPhone's guide with no computer connected; what it gives connects this person's one, of that system. */
async function guide(list: DevicesList = only()) {
  const { api, client } = await show(
    <Stacked
      first={null}
      screens={{ [GUIDE]: IphoneSetupScreen, "/settings/devices/connect": ConnectRoute }}
      starts={[GUIDE]}
    />,
    { state: acmeState(), server: (api) => fakeDevicesOf.get(api)?.set(list) },
  );
  now = (list) =>
    tell(() => {
      fakeDevicesOf.get(api)?.set(list);
      void client.invalidateQueries({ queryKey: keys.devices(ORG_ID) });
    });
  return (os: string) =>
    tell(() => {
      fakeDevicesOf.get(api)?.set(only(os));
      fakeDevicesOf.get(api)?.setLink({ status: "joined", machineId: MAC });
      void client.invalidateQueries({ queryKey: keys.devices(ORG_ID) });
    });
}

test("an iPhone with no Mac goes to the Mac's steps, never back to the list that sent it here", async () => {
  const connects = await guide();
  await press("Connect a Mac");
  expect(words()).toContain("Get the agentes.chat app on it");
  expect(pressable("Connect this iPhone")).toBeNull();

  await press("Share the link");
  const { message } = phone.opened.at(-1) as { message: string };
  expect(message).toEndWith("/download");
  expect(words()).toContain(message.replace(/^https?:\/\//, ""));

  // The Mac is in: the guide goes on by itself, on that Mac.
  await connects("darwin");
  await until(() => expect(words()).toContain("Plug into Sam's MacBook Pro"));
  expect(words()).not.toContain("Get the agentes.chat app on it");
});

test("the terminal line, for a Mac that can't install the app, comes back to the guide too", async () => {
  const connects = await guide();
  await press("Connect a Mac");
  await press("Can't install the app on it? Use a terminal line");
  expect(words()).toContain("Works once, for 10 minutes");
  await connects("darwin");
  await until(() => expect(words()).toContain("Plug into Sam's MacBook Pro"));
});

test("a computer that can't take an iPhone is said to be in, and a Mac is still asked for", async () => {
  const connects = await guide();
  await press("Connect a Mac");
  await connects("win32");
  await until(() => expect(words()).toContain("Connected: Sam's MacBook Pro"));
  expect(words()).toContain("An iPhone connects through a Mac of yours");
  expect(pressable("Done")).toBeNull();
});

test("the terminal line for a Mac has no Windows one beside it, and another computer's Done goes back to the guide", async () => {
  const connects = await guide();
  await press("Connect a Mac");
  await press("Can't install the app on it? Use a terminal line");
  expect(pressable("Windows")).toBeNull();
  await connects("linux");
  await until(() => expect(pressable("Done")).not.toBeNull());
  await press("Done");
  expect(words()).toContain("Connect this iPhone");
  expect(pressable("Connect a Mac")).not.toBeNull();
});

test("with several Macs the guide starts on one that is on, never by asking to connect one", async () => {
  const [mac] = only("darwin").devices;
  if (!mac) throw new Error("no Mac");
  const off = { ...mac, id: "m-old", name: "Old Mac mini", status: { kind: "offline" as const, lastSeenAt: null } };
  await guide({ ...only(), devices: [off, mac] });
  expect(words()).toContain("Plug into Sam's MacBook Pro");
  expect(pressable("Connect a Mac")).toBeNull();
  // The other is one touch away.
  await press("Computer");
  expect(words()).toContain("Old Mac mini");
});

const named = (name: string, on = true, over = {}) => ({
  ...(only("darwin").devices[0] as ComputerDevice),
  ...{ id: name, name, status: on ? { kind: "ready" as const } : { kind: "offline" as const, lastSeenAt: null } },
  ...over,
});

test("a Mac that is off is said to be off, and another can be connected, which the guide then goes on with", async () => {
  await guide({ ...only(), devices: [named("Old Mac mini", false)] });
  expect(words()).toContain("Old Mac mini is offline.");
  expect(words()).not.toContain("Waiting for Old Mac mini");
  await press("Connect a Mac");
  expect(words()).toContain("Get the agentes.chat app on it");
  await now({ ...only(), devices: [named("Old Mac mini", false), named("New Mac")] });
  await until(() => expect(words()).toContain("Plug into New Mac"));
  expect(words()).not.toContain("offline");
});

test("the Mac the guide started on stays when it drops for a moment, the cable already in it", async () => {
  await guide({ ...only(), devices: [named("Mac A"), named("Mac B")] });
  await now({ ...only(), devices: [named("Mac A", false), named("Mac B")] });
  await until(() => expect(words()).toContain("Mac A is offline."));
  expect(words()).toContain("Plug into Mac A");
  // Another one is on: the picker has it, with nothing to connect.
  expect(pressable("Connect a Mac")).toBeNull();
});

test("a Mac that is on and sees this iPhone comes before the one found first, and one picked before both", () => {
  const phones = acmeDevices()
    .devices.flatMap((d) => d.phones.filter((p) => p.platform === "ios"))
    .slice(0, 1);
  const [a, b] = [named("Mac A"), named("Mac B", true, { phones })];
  const at = (hosts: ComputerDevice[], picked: string | null = null) =>
    guideHost(hosts, hosts, { picked, found: "Mac A" }, "ios", phones[0]?.model)?.name;
  expect([at([a, b]), at([a, b], "Mac A")]).toEqual(["Mac B", "Mac A"]);
  // One that is off may have seen it long ago: it says nothing of where the cable is now.
  expect(at([a, named("Mac B", false, { phones })])).toBe("Mac A");
});

test("a Mac connected for the whole machine says why the iPhone still waits", async () => {
  await guide();
  await press("Connect a Mac");
  await now({ ...only(), devices: [named("Rack Mac", true, { systemMode: true })] });
  await until(() => expect(words()).toContain("Rack Mac runs as a server"));
  expect(words()).not.toContain("An iPhone connects through a Mac of yours");
});

test("a colleague's Mac with their iPhone is not where mine connects", async () => {
  const list = acmeDevices();
  await guide({ ...list, devices: list.devices.filter((d) => d.id === IMAC) });
  expect(words()).not.toContain("Ana's");
  expect(pressable("Connect a Mac")).not.toBeNull();
});
