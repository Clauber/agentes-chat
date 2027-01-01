import { beforeEach, expect, mock, test } from "bun:test";
import type { CarLinkNative } from "../../src/features/car/native";

/** React Native's one emitter, as the system's side calls it (`emit`) and `AppState` hears it. */
const heard: string[] = [];
const emitter = {
  emit(event: string, ...args: { app_state: string }[]) {
    if (event === "appStateDidChange") heard.push(args[0]?.app_state ?? "");
    else heard.push(event);
  },
};
/** The phone's own window while a car shows the app; null with no car. */
let phone: "active" | "inactive" | "background" | null = "background";
let changed: ((event: { state: "active" | "inactive" | "background" }) => void) | null = null;
const link = {
  phone: () => phone,
  addListener: (_event: "onPhone", listener: NonNullable<typeof changed>) => {
    changed = listener;
    return { remove: () => {} };
  },
} as unknown as CarLinkNative;
mock.module("expo", () => ({ requireOptionalNativeModule: (name: string) => (name === "CarLink" ? link : null) }));
mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  AppRegistry: {},
  DeviceEventEmitter: emitter,
  AppState: { currentState: "active" },
}));
// What the app starts with, before any screen: a call from the car, with the phone in a pocket.
await import("../../src/features/car/headless");
const atFirst = [...heard];
/** The system says how the app is. */
const system = (state: string) => emitter.emit("appStateDidChange", { app_state: state });

beforeEach(() => {
  heard.length = 0;
  phone = null;
});

test("with no car, the app is as the system says", () => {
  system("inactive");
  system("active");
  emitter.emit("memoryWarning");
  expect(heard).toEqual(["inactive", "active", "memoryWarning"]);
});

test("the car opens the app with the phone locked: the app stays behind, so nothing there reads as seen", () => {
  phone = "background";
  system("background");
  system("active");
  expect(heard).toEqual(["background", "background"]);
});

test("the phone is locked and opened again while the car shows the app, which the system says nothing of", () => {
  phone = "background";
  changed?.({ state: "background" });
  phone = "active";
  changed?.({ state: "active" });
  expect(heard).toEqual(["background", "active"]);
});

test("the app's code starts for a call from the car, with the phone in a pocket: the app is behind from the first", () => {
  expect(atFirst).toEqual(["background"]);
});
