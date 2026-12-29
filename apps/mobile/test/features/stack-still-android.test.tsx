import { expect, mock, test } from "bun:test";
import { useContext } from "react";
import "../native";

// Before anything of the app loads: some of it asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { show } = await import("../render");

type Route = { name: string; key: string; params?: object };
type Options = { animation?: string; unstable_nativeProps?: object };
let optionsOf = (_: { route: Route; navigation: { getState(): { routes: Route[] } } }): Options => ({});
let tabsShown: { current: boolean } | null = null;

const router = await import("expo-router");
const { AndroidTabsShown } = await import("../../src/ui/navigation");
const Stack = ({ screenOptions }: { screenOptions: typeof optionsOf }) => {
  optionsOf = screenOptions;
  tabsShown = useContext(AndroidTabsShown);
  return null;
};
mock.module("expo-router", () => ({ ...router, Stack: Object.assign(Stack, { Screen: () => null }) }));

const { default: Screens } = await import("../../app/(app)/(main)/_layout");

const tabs = { name: "(tabs)", key: "root" };
/** The options of `route` as the screen right over the tabs. */
const over = (route: Route) => optionsOf({ route, navigation: { getState: () => ({ routes: [tabs, route] }) } });

test("the conversation the app starts on stays opaque once it drops the mark that brought it in place", async () => {
  await show(<Screens />);
  const chat = { name: "chat/[channelId]", key: "chat", params: { channelId: "c1" } };
  expect(over({ ...chat, params: { ...chat.params, still: "1" } })).toMatchObject({ animation: "none" });
  // The tabs were on screen for a moment before it came over them.
  if (tabsShown) tabsShown.current = true;
  expect(over(chat).unstable_nativeProps).toEqual({});
  // A later push over the tabs still keeps them under it.
  expect(over({ ...chat, key: "next" }).unstable_nativeProps).toEqual({ stackPresentation: "transparentModal" });
});
