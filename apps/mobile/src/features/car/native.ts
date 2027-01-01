import { requireOptionalNativeModule } from "expo";
import { AppState, type AppStateStatus, DeviceEventEmitter, Platform } from "react-native";

/**
 * CarPlay (ADR 0356) is native and runs with none of this JavaScript (apps/mobile/carplay): what the two need of each
 * other goes through modules/car-link. A build without the module (Android, an older build) has nothing to tell. The
 * calls it places come as any other of the phone's own (`src/features/calls/system-call.ts`).
 */
export interface CarLinkNative {
  share(session: Record<string, string>): void;
  clear(): void;
  /** How the phone's own window is while a car shows the app. Null: no car does. */
  phone(): AppStateStatus | null;
  addListener(event: "onPhone", listener: (event: { state: AppStateStatus }) => void): { remove(): void };
}

export const carLink = Platform.OS === "ios" ? requireOptionalNativeModule<CarLinkNative>("CarLink") : null;

/**
 * The app's state as the phone's own window has it, for everything that asks React Native for it. While a car's screen
 * shows the app the system calls it active, with the phone locked in a pocket: the open conversation would be marked
 * read there and its pushes hushed, with nobody looking.
 */
export function followPhoneWindow(link = carLink) {
  if (!link) return;
  const emit = DeviceEventEmitter.emit.bind(DeviceEventEmitter);
  const tell = (state: AppStateStatus) => emit("appStateDidChange", { app_state: state });
  DeviceEventEmitter.emit = (event, ...args) => {
    const phone = event === "appStateDidChange" ? link.phone() : null;
    if (phone) tell(phone);
    else emit(event, ...args);
  };
  link.addListener("onPhone", ({ state }) => tell(state));
  // Started for a call from the car, with the phone in a pocket, this code has the system's word for how the app is.
  const now = link.phone();
  if (now && now !== AppState.currentState) tell(now);
}
