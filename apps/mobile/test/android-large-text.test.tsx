import { beforeEach, expect, test } from "bun:test";
import { phone, styleOf } from "./native";

// Before anything of the app loads: its kit asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android", Version: 34 });
const { on, show } = await import("./render");
const { LineIcon } = await import("../src/ui");
const { Text, textLineOf } = await import("../src/ui/Text");
const { drawnAt } = await import("../src/ui/text-scale");
const { leadBox } = await import("../src/ui/type-scale");

beforeEach(() => {
  Object.assign(Platform, { Version: 34 });
  phone.fontScale = 2;
});

test("an icon beside words stands on their line as Android 14 draws it, not on one twice as tall", async () => {
  await show(
    <LineIcon variant="body" size={20}>
      <Text>icon</Text>
    </LineIcon>,
    { fontScale: 2 },
  );
  // Body (16/24) at the largest setting: letters of 28 on a line of 36, whose reading middle is 20.24 down.
  const line = { height: 36, middle: 18 + 0.08 * 28 };
  expect(textLineOf("body", 2)).toEqual(line);
  expect(styleOf(on().getByText("icon").parentElement as Element)).toMatchObject(leadBox(line, 20));
});

test("before Android 14 the system grows words by the setting itself", () => {
  Object.assign(Platform, { Version: 33 });
  expect(textLineOf("body", 2)).toEqual({ height: 48, middle: 24 + 0.08 * 32 });
});

test("the app's own step comes before the system's curve, and a cap bounds the two", () => {
  // The app's largest step alone changes nothing of how the system grows a text at its default size.
  phone.fontScale = 1;
  expect(drawnAt(24, 21 / 17)).toBeCloseTo(24 * (21 / 17), 6);
  // With the system's 1.3 too: 24 becomes 29.6 of the app's, which the curve barely grows.
  phone.fontScale = 1.3;
  expect(drawnAt(24, 1.3 * (21 / 17))).toBeCloseTo(29.79, 1);
  // Capped (a time, a chip): the curve while it is under the cap, then the cap.
  expect(drawnAt(16, 1.3)).toBeCloseTo(20.2, 6);
  phone.fontScale = 2;
  expect(drawnAt(16, 1.3)).toBeCloseTo(20.8, 6);
});
