import { expect, test } from "bun:test";
import { contrastRatio } from "@agenteschat/tokens/accent";
import { teamTones } from "@agenteschat/ui/sky/team";
import { animate, given } from "../native";
import { phone, show, tell } from "../render";

// Before the page loads, which asks once: only Android's back arrow takes a color of the page's.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { holdCallBar } = await import("../../src/features/calls/bar");
const { CoverStep } = await import("../../src/features/ai/CoverStep");
const { ThemeSchemeOverride, useTheme } = await import("../../src/ui/theme");

const DAY = 1;
let ink = "";
function Page() {
  ink = useTheme().colors.ink;
  return <CoverStep scene={() => null} title="Who uses this AI?" />;
}
const arrow = () => document.querySelector("[data-tint]")?.getAttribute("data-tint");

/** The page with `down` points gone under its bar. */
async function scrolledTo(down: number) {
  const page = [...document.querySelectorAll("*")].find((el) => given.get(el)?.onScroll);
  await tell(() => {
    given.get(page as Element)?.onScroll({ nativeEvent: { contentOffset: { x: 0, y: down } } });
    animate();
  });
}

test.each(["light", "dark"] as const)("over the sky the clock and the back arrow are white (%s)", async (scheme) => {
  await show(
    <ThemeSchemeOverride scheme={scheme}>
      <Page />
    </ThemeSchemeOverride>,
  );
  expect(phone.clock).toBe("light");
  expect(arrow()).toBe("#ffffff");
  // The two stand on the top of the sky, its two deepest tones: the day's too, where the page's dark ink reads worse.
  for (const tone of teamTones(DAY, scheme === "light" ? "#ffffff" : "#1c1c1e").slice(0, 2)) {
    expect(contrastRatio("#ffffff", tone)).toBeGreaterThan(4.4);
    if (scheme === "light") expect(contrastRatio("#ffffff", tone)).toBeGreaterThan(contrastRatio(ink, tone));
  }

  // Once the bar's own ground is in, they are the page's again.
  await scrolledTo(400);
  expect(phone.clock).toBeNull();
  expect(arrow()).toBe(ink);
  await scrolledTo(0);
  expect(arrow()).toBe("#ffffff");

  // Under a bar of the app's own the sky isn't behind the clock.
  let gone = () => {};
  await tell(() => {
    gone = holdCallBar();
  });
  expect(phone.clock).toBeNull();
  await tell(() => gone());
  expect(phone.clock).toBe("light");
});
