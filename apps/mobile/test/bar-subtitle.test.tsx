import { expect, test } from "bun:test";
import { on, show } from "./render";

const { View } = await import("react-native");
const { PushedHeader } = await import("../src/features/shared/parts");

test("a pushed screen's bar puts nothing in the screen, only the navigator's own options", async () => {
  // The navigator finds a screen's list through the screen's first children (to fold a large title, to turn the bar
  // to glass as the list scrolls under it): a view of the bar placed there hid the list from it, and large titles
  // stayed open over the lists.
  const actions = [{ icon: "more" as const, sf: "ellipsis" as const, label: "More", onPress: () => {} }];
  await show(
    <View testID="page">
      <PushedHeader title="Connect" subtitle="Step 1 of 3" actions={actions} action={{ label: "Save", onPress() {} }} />
    </View>,
  );
  const drawn = [...on().getByTestId("page").children];
  expect(drawn.map((el) => el.hasAttribute("data-bar"))).toEqual([true]);
  expect(drawn[0]?.textContent).toContain("Step 1 of 3");
});
