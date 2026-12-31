import { type ReactNode, type Ref, useState } from "react";
import { type FlatListInstance, type FlatListProps, StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RefreshControl } from "@/ui";
import { DRAG_DISMISS } from "@/ui/auth/AuthScaffold";
import { BUTTON_SIZES } from "@/ui/Button";
import { dockRoom } from "@/ui/dock-shape";
import { NavBarScrim } from "@/ui/navigation";
import { PageFoot } from "@/ui/PageFoot";
import { useReadableSide } from "@/ui/pane";
import { SPACE } from "@/ui/rhythm";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { closeWaitingRows } from "@/ui/swipe-open";
import { os } from "@/ui/Text";
import { useColors } from "./hooks";
import { PaperBar, type PaperBarEnd, PaperHead, usePaper } from "./PaperPage";
import { FocusLive } from "./parts";

/** What a list of rows may say of itself, the rest being the page's. */
type Rows<T> = Pick<
  FlatListProps<T>,
  | "data"
  | "renderItem"
  | "keyExtractor"
  | "extraData"
  | "initialNumToRender"
  | "maxToRenderPerBatch"
  | "windowSize"
  | "ListEmptyComponent"
  | "ListFooterComponent"
  | "automaticallyAdjustKeyboardInsets"
>;

type PaperListProps<T> = Rows<T> &
  PaperBarEnd & {
    title: string;
    /** Whose it is or where it stands, in one quiet line under the title. */
    subtitle?: string | undefined;
    /** Its facts (`PageChip`), under the title too. */
    chips?: ReactNode;
    /** What stands between the title and the rows, and goes with them (a search's field, a choice). */
    head?: ReactNode;
    /** A pull reads the rows again (`usePullRefresh`). */
    pull?: { refreshing: boolean; onRefresh: () => void } | undefined;
    /** The page's one action, at its foot (`PageFoot`). */
    foot?: ReactNode;
    /** From the rows to the screen's sides. */
    side?: number;
    list?: Ref<FlatListInstance>;
  };

/**
 * A page (ADR 0339) whose rows are too many to be drawn whole: what `PaperScreen` is, over a list that draws only what is
 * near the screen. Its title and what stands under it scroll with the rows.
 */
export function PaperList<T>({
  title,
  subtitle,
  chips,
  head,
  pull,
  foot,
  side = 0,
  list,
  actions,
  action,
  right,
  ...rows
}: PaperListProps<T>) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { paper, onScroll } = usePaper();
  const [footHeight, setFootHeight] = useState<number>(BUTTON_SIZES.md.height);
  // On a large screen the rows keep to the readable column (ADR 0212); the title finds it by itself.
  const readable = useReadableSide();
  const inner = side + readable;
  return (
    <View style={[styles.page, { backgroundColor: c.bg }]}>
      <FocusLive>
        <Animated.FlatList<T>
          {...rows}
          {...(list ? { ref: list } : {})}
          style={styles.page}
          onScroll={onScroll}
          onScrollBeginDrag={() => void closeWaitingRows()}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={DRAG_DISMISS}
          showsVerticalScrollIndicator={SCROLL_BARS}
          contentContainerStyle={{
            paddingHorizontal: inner,
            paddingBottom: foot ? dockRoom(os, insets.bottom, footHeight) : insets.bottom + SPACE[8],
          }}
          ListHeaderComponentStyle={{ marginHorizontal: -inner }}
          ListHeaderComponent={
            <>
              <PaperHead paper={paper} title={title} line={subtitle} chips={chips} />
              <View style={[styles.head, { paddingHorizontal: inner }]}>{head}</View>
            </>
          }
          {...(pull
            ? {
                refreshControl: (
                  <RefreshControl
                    refreshing={pull.refreshing}
                    onRefresh={pull.onRefresh}
                    progressViewOffset={paper.bar}
                  />
                ),
              }
            : {})}
        />
      </FocusLive>
      <PaperBar paper={paper} title={title} actions={actions} action={action} right={right} />
      {foot ? (
        <PageFoot height={footHeight} onHeight={setFootHeight}>
          {foot}
        </PageFoot>
      ) : (
        <NavBarScrim color={c.bg} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  // As under the title of a page that simply scrolls.
  head: { paddingTop: SPACE[2] },
});
