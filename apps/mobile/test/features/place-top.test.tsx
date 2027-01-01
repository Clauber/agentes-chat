import { expect, test } from "bun:test";
import { on, show } from "../render";

const { SafeAreaInsetsContext } = await import("react-native-safe-area-context");
const { PlaceTop } = await import("../../src/features/shared/PlaceTop");
const { Text } = await import("../../src/ui/Text");

/** What a place shows from its bar down, in its order, with the system keeping that much of the window's right side. */
async function order(right: number) {
  await show(
    <SafeAreaInsetsContext.Provider value={{ top: right ? 0 : 62, left: 0, right, bottom: 34 }}>
      <PlaceTop cards={<Text>cards</Text>} words={<Text>words</Text>}>
        <Text>list</Text>
      </PlaceTop>
    </SafeAreaInsetsContext.Provider>,
  );
  return on()
    .getAllByText(/^(cards|words|list)$/)
    .map((el) => el.textContent);
}

test("a place's cards lead it, but where the clock stands at the side they would go under, they begin under it", async () => {
  expect(await order(0)).toEqual(["cards", "words", "list"]);
  expect(await order(84)).toEqual(["words", "cards", "list"]);
});
