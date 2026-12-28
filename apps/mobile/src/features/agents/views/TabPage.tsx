import { Children, isValidElement, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { GROUPED_ROW, SkeletonOver, useFirstLoad } from "@/ui";
import { SOFT_RADIUS } from "@/ui/radius";
import { LandRow } from "../../chats/HomeSection";
import { useColors } from "../../shared/hooks";

/**
 * One part of an agent on its own screen (Access, Memory, what it did for you), its sections as children. While its
 * data loads the first time, grouped lists stand in for them, so nothing pops in; then the stand-ins fade and the
 * sections rise in, one after the other. A view that opens with its data just shows, and so does a refetch.
 */
export function TabPage({ loading, bones, children }: { loading: boolean; bones: number; children: ReactNode }) {
  const first = useFirstLoad(loading);
  const sections = Children.toArray(children).filter(isValidElement);
  return (
    <View>
      {first.skeleton ? (
        <SkeletonOver leaving={first.landing}>
          <GroupBones groups={bones} />
        </SkeletonOver>
      ) : null}
      {loading
        ? null
        : sections.map((section, i) => (
            // A section that grows moves the ones under it as its own rows move (`GroupedList`).
            <LandRow key={section.key ?? i} land={first.landing} index={i} moves>
              {section}
            </LandRow>
          ))}
    </View>
  );
}

/** Stand-ins shaped as grouped lists: a header's bar, then a group of one or two rows. */
function GroupBones({ groups }: { groups: number }) {
  const c = useColors();
  const bone = { backgroundColor: c.sunken };
  return (
    <View>
      {BONES.slice(0, groups).map((rows, g) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed shapes, never reordered
        <View key={g}>
          <View style={styles.boneHead}>
            <View style={[styles.boneBar, bone]} />
          </View>
          <View style={[styles.boneList, { backgroundColor: c.raised }]}>
            {rows.map((width, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed shapes, never reordered
              <View key={i} style={styles.boneRow}>
                <View style={[styles.boneTile, bone]} />
                <View style={styles.grow}>
                  <View style={[styles.boneLabel, bone, { width: `${width}%` }]} />
                </View>
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

/** The stand-in groups: each one's rows, as the label's width in percent of its column. */
const BONES: number[][] = [[52, 38], [44], [58, 36]];

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  // A grouped header's room (28 above its 20 line, 8 under), the bar in the line's middle.
  boneHead: { height: 56 },
  boneBar: { position: "absolute", left: 4, top: 33, width: 96, height: 10, borderRadius: 5 },
  boneLabel: { height: 12, borderRadius: 6 },
  // As `GroupedList`'s card.
  boneList: { borderRadius: SOFT_RADIUS, overflow: "hidden" },
  boneRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: GROUPED_ROW.minHeight,
    paddingHorizontal: GROUPED_ROW.padX,
  },
  boneTile: { width: 22, height: 22, borderRadius: 7 },
});
