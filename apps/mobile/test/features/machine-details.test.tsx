import { expect, test } from "bun:test";
import { fakeMachinesOf } from "../../../web/test/fake-api";
import { phone, press, pressable, show, words } from "../render";

const { MachineScreen } = await import("../../src/features/settings/MachineScreen");

const computer = (canManage: boolean) =>
  show(<MachineScreen machineId="m1" />, {
    server: (api) => void fakeMachinesOf.get(api)?.pair({ id: "m1", name: "Studio", canManage }),
  });

test("a computer opens its details for who manages it, and only says how it is to anyone else", async () => {
  await computer(true);
  await press(/^Ready, Linux/);
  expect(phone.opened).toHaveLength(1);
  await computer(false);
  expect(words()).toContain("Ready");
  expect(pressable(/^Ready, Linux/)).toBeNull();
});
