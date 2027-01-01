import { AppRegistry, Platform } from "react-native";
import type { CarNotice } from "./notice";

/** What Android starts of the app when a message is answered or heard in the car, with no screen (ADR 0354). */
if (Platform.OS === "android") {
  AppRegistry.registerHeadlessTask("CarNotice", () => async (did: CarNotice) => {
    const { carNotice } = require("./notice") as typeof import("./notice");
    await carNotice(did);
  });
}
