import { expect, test } from "bun:test";
import { styleOf } from "../native";
import { show, toPress } from "../render";

const { SafeAreaInsetsContext } = await import("react-native-safe-area-context");
const { HeaderPill } = await import("../../src/features/chat/HeaderPill");

test("on a closed iPhone Duo a conversation's name has the whole line, and stands in the middle of the page", async () => {
  await show(
    <SafeAreaInsetsContext.Provider value={{ top: 0, left: 0, right: 84, bottom: 21 }}>
      <HeaderPill title="Quem confere a lista?" label="Thread" sides={{ left: 1, right: 1 }} onPress={() => {}} />
    </SafeAreaInsetsContext.Provider>,
    { width: 466, height: 678 },
  );
  const { width, paddingEnd } = styleOf(toPress("Thread").parentElement?.parentElement as HTMLElement);
  // Read off the Simulator: the page is 382 wide, and its bar sets a title in the middle of what it has, from 20 in to
  // the page's end. Its buttons are under the clock.
  const [starts, ends] = [20, 382];
  expect(Number(width)).toBeLessThanOrEqual(ends - starts);
  expect((starts + ends) / 2 - Number(paddingEnd) / 2).toBe(382 / 2);
  expect(Number(width) - Number(paddingEnd)).toBeGreaterThanOrEqual(320);
});
