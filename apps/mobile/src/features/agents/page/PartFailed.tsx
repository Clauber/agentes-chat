import { View } from "react-native";
import { LoadFailed } from "../../shared/FirstUse";
import { useSurface } from "../../shared/parts";

/** A part of the page that didn't load, in the card its rows would stand on: why, and asking again. */
export function PartFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <View style={useSurface()}>
      <LoadFailed size="inline" error={error} onRetry={onRetry} />
    </View>
  );
}
