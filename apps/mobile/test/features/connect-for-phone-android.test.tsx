import { expect, test } from "bun:test";
import { keys } from "@agenteschat/client";
import { fakeDevicesOf } from "../../../web/test/fake-api";
import { acmeDevices, acmeState, MAC } from "../../../web/test/fixtures/devices";
import { ORG_ID, pressable, show, tell, until, words } from "../render";

await import("../native");
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { AndroidSetupScreen } = await import("../../src/features/devices/AndroidSetupScreen");
const { ConnectScreen } = await import("../../src/features/devices/ConnectScreen");

/** The phone's guide with that many computers of this person's. */
const guide = (count: number, over = {}, screen = <AndroidSetupScreen />) => {
  const list = acmeDevices();
  const mine = list.devices.filter((d) => d.id === MAC).map((d) => ({ ...d, os: "win32", phones: [] }));
  const devices = ["Front desk", "Back office"]
    .slice(0, count)
    .flatMap((name) => mine.map((d) => ({ ...d, id: name, name, ...over })));
  return show(screen, {
    state: acmeState(),
    server: (api) => fakeDevicesOf.get(api)?.set({ ...list, devices }),
  });
};

test("an Android phone's guide asks to connect a computer only while there is none", async () => {
  await guide(0);
  expect(pressable("Connect a computer")).not.toBeNull();
  await guide(2);
  expect(words()).toContain("Front desk");
  expect(pressable("Connect a computer")).toBeNull();
});

test("a computer that is off is said to be off before its first step, with the way to connect another", async () => {
  await guide(1, { status: { kind: "offline", lastSeenAt: null } });
  expect(words()).toContain("Front desk is offline.");
  expect(pressable("Connect a computer")).not.toBeNull();
});

test("one connected as a server says why the phone still waits", async () => {
  const { api, client } = await guide(0, {}, <ConnectScreen kind="app" forPhone />);
  const [d] = acmeDevices().devices.filter((d) => d.id === MAC);
  if (!d) throw new Error("no computer");
  await tell(() => {
    fakeDevicesOf.get(api)?.set({ ...acmeDevices(), devices: [{ ...d, os: "linux", systemMode: true, phones: [] }] });
    void client.invalidateQueries({ queryKey: keys.devices(ORG_ID) });
  });
  await until(() => expect(words()).toContain("Sam's MacBook Pro runs as a server"));
});
