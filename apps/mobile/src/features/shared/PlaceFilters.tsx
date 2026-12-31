import { StyleSheet, View } from "react-native";
import { type GlassTab, GlassTabs, type GlassTabsProps, type IconName, RowMenu, type RowMenuItem } from "@/ui";
import { SPACE } from "@/ui/rhythm";

export type PlaceFiltersProps<K extends string> = Omit<GlassTabsProps<K>, "end"> & {
  /**
   * The one in effect when it is one of the menu's: its word comes right after the first, where it is whole in sight on
   * any phone. At the end the words before it pushed it past the edge.
   */
  asked?: GlassTab<K> | null;
  /** What the round button at the row's end opens: what has no word of its own there, what acts on the whole list. */
  menu: { label: string; icon: IconName; items: readonly RowMenuItem[] };
};

/**
 * The words over a place's list (Conversas, Drive, Agentes, Caixa): which part of it shows, each with how many it holds,
 * and at the row's end the menu of the list itself. They stand where a heading would: what the list is called says less
 * than what is in it.
 */
export function PlaceFilters<K extends string>({ menu, asked, items, ...words }: PlaceFiltersProps<K>) {
  return (
    <View style={styles.row}>
      <GlassTabs
        {...words}
        items={asked ? [...items.slice(0, 1), asked, ...items.slice(1)] : items}
        end={<RowMenu look="float" icon={menu.icon} label={menu.label} items={menu.items} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // A step off what stands over the list. Its first row brings its own room, but not the color under it once swiped.
  row: { paddingTop: SPACE[3], paddingBottom: SPACE[2] },
});
