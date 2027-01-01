import { Sheet } from "@lodev09/react-native-true-sheet/navigation/expo-router";
import { useMemo } from "react";
import { useRouteSheetOptions } from "@/ui/Sheet";

/** A link straight to a sheet still has the preview's tabs under it, as the app's sheets have its screens. */
export const unstable_settings = { anchor: "(tabs)" };

/**
 * Measuring builds only: the preview's tabs (`(tabs)`) and, presented over them as the app presents its own
 * (`app/(app)/_layout.tsx`: TrueSheet's navigator), "Share" at the app's heights.
 */
export default function PreviewSheets() {
  const sheet = useRouteSheetOptions();
  const shareTo = useMemo(() => sheet([0.72, 1]), [sheet]);
  return (
    <Sheet screenOptions={shareTo}>
      <Sheet.Screen name="(tabs)" />
      <Sheet.Screen name="share" />
    </Sheet>
  );
}
