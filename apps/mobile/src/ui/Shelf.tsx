import { Children, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useFontScale } from "./text-scale";
import { CHROME_MAX_SCALE } from "./type-scale";

/**
 * Tiles in rows, as on a shelf: each `tile` wide, the first and the last of a row on the edges of what holds them. Four
 * to a row, and three where the text is large, so their names have room; `across`, for tiles that say nothing.
 */
export function Shelf({
  tile,
  gap,
  across: given,
  children,
}: {
  tile: number;
  gap: number;
  across?: number;
  children: ReactNode;
}) {
  const large = useFontScale() > CHROME_MAX_SCALE;
  const across = given ?? (large ? 3 : 4);
  const tiles = Children.toArray(children);
  // A last row is filled with empty places, so what it has stands under the rows over it.
  while (tiles.length % across) tiles.push(<View key={`empty ${tiles.length}`} style={{ width: tile }} />);
  const rows = Array.from({ length: tiles.length / across }, (_, i) => tiles.slice(i * across, (i + 1) * across));
  return (
    <View style={{ gap }}>
      {rows.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a row is its place on the shelf
        <View key={i} style={styles.row}>
          {row}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: "row", justifyContent: "space-between" } });
