import { requireOptionalNativeModule } from "expo";
import { readValueSync, STORED, writeValueSync } from "@/lib/storage";
import { createHomeStore, type WidgetDisplay } from "./logic";

// An older build without the native target must not offer a widget it can't display.
const display = requireOptionalNativeModule<WidgetDisplay>("HomeWidgets");
export const homeWidgets = display
  ? createHomeStore({
      display,
      read: () => readValueSync(STORED.homeWidgets),
      save: (json) => writeValueSync(STORED.homeWidgets, json),
    })
  : null;
