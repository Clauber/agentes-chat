import { expect, test } from "bun:test";
import { useState } from "react";
import "../native";

// Before anything of the app loads: some of it asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android", Version: 35 });
const { show, tell } = await import("../render");
const { HeaderHeightContext } = await import("expo-router/react-navigation");
const { SafeAreaInsetsContext } = await import("react-native-safe-area-context");
const { UnderBar } = await import("../../src/features/shared/UnderBar");
const { useBarHeight } = await import("../../src/ui/useBarHeight");

/** The system's toolbar, and the status bar over it with no bar of the app's over the page. */
const TOOLBAR = 64;
const STATUS = 24;
const WITH_STATUS = TOOLBAR + STATUS;

const INSETS = { top: STATUS, bottom: 24, left: 0, right: 0 };

test.each([
  ["opened under a bar", true, TOOLBAR, false],
  ["opened under none", false, WITH_STATUS, false],
  ["opened under a bar, its insets a moment late", true, WITH_STATUS, true],
])("on Android a page, and a part of it that comes later, %s", async (_, up, told, late) => {
  let set = (_next: { up?: boolean; height?: number }) => {};
  let end = 0;
  function Part() {
    end = useBarHeight();
    return null;
  }
  function App() {
    const [now, setNow] = useState({ up, height: told });
    set = (next) => setNow((was) => ({ ...was, ...next }));
    const part = (
      <HeaderHeightContext.Provider value={now.height}>
        <Part />
      </HeaderHeightContext.Provider>
    );
    return (
      <SafeAreaInsetsContext.Provider value={INSETS}>
        <UnderBar bar={now.up ? <p>band</p> : null}>
          {late ? <SafeAreaInsetsContext.Provider value={INSETS}>{part}</SafeAreaInsetsContext.Provider> : part}
        </UnderBar>
      </SafeAreaInsetsContext.Provider>
    );
  }
  await show(<App />);
  expect(end).toBe(up ? TOOLBAR : WITH_STATUS);
  for (const next of [!up, up]) {
    const there = next ? TOOLBAR : WITH_STATUS;
    await tell(() => set({ up: next }));
    expect(end).toBe(there);
    await tell(() => set({ height: there }));
    expect(end).toBe(there);
  }
});
