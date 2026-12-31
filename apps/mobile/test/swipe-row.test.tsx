import { expect, test } from "bun:test";
import { gesturesOf, isOn, pans } from "./native";
import { pressable, show, tell, toPress } from "./render";

const { ListRow } = await import("../src/ui/ListRow");
const { SwipeRow } = await import("../src/ui/SwipeRow");

/** A finger comes down on this, goes to a side and lets go. False: no row takes it, so it is the page's way back. */
async function drag(name: string, across: number) {
  const [pan] = gesturesOf(pans, toPress(name)).filter(isOn);
  const [toLeft, toRight] = pan?.activeOffsetX ?? [];
  if (!pan || (across > toLeft && across < toRight)) return false;
  const at = { absoluteX: across, translationX: across, velocityX: 0, canceled: false };
  await tell(() => {
    pan.onBegin({ ...at, absoluteX: 0, translationX: 0 });
    pan.onActivate(at);
    pan.onUpdate(at);
    pan.onDeactivate(at);
  });
  return true;
}

test("a finger on the key a row waits open on still moves the row: pulled on it does it, pulled back it closes", async () => {
  let read = 0;
  await show(
    <SwipeRow left={{ label: "Mark as read", icon: "read", onAction: () => read++ }}>
      <ListRow title="Lin Zhou" accessibilityRole="button" accessibilityLabel="Lin Zhou" onPress={() => {}} />
    </SwipeRow>,
  );
  await drag("Lin Zhou", 90);
  expect(read).toBe(0);
  expect(await drag("Mark as read", -90)).toBe(true);
  expect(pressable("Mark as read")).toBeNull();
  await drag("Lin Zhou", 90);
  expect(await drag("Mark as read", 260)).toBe(true);
  expect(read).toBe(1);
});
