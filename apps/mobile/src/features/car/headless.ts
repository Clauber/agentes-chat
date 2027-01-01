import { AppRegistry, Platform } from "react-native";
import { followPhoneWindow } from "./native";
import type { CarNotice } from "./notice";

/**
 * What a car has of the app with none of its screens open. On an iPhone, a call from the car's screen starts this code
 * with the phone in a pocket (ADR 0356). On Android, a message answered or heard in the car does (ADR 0354).
 */
followPhoneWindow();
if (Platform.OS === "android") {
  AppRegistry.registerHeadlessTask("CarNotice", () => async (did: CarNotice) => {
    const { carNotice } = require("./notice") as typeof import("./notice");
    await carNotice(did);
  });
}
