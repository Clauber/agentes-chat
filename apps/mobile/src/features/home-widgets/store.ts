import { requireOptionalNativeModule } from "expo";
import { readValueSync, STORED, writeValue, writeValueSync } from "@/lib/storage";
import { createHomeStore, type WidgetDisplay } from "./logic";

// An older build without the native target must not offer a widget it can't display.
const display = requireOptionalNativeModule<WidgetDisplay>("HomeWidgets");
export const homeWidgets = display
  ? createHomeStore({
      display,
      read: () => readValueSync(STORED.homeWidgets),
      save: (json) => writeValueSync(STORED.homeWidgets, json),
      team: {
        read: () => readValueSync(STORED.homeWidgetTeam),
        save: (place) => void writeValue(STORED.homeWidgetTeam, place),
      },
    })
  : null;
