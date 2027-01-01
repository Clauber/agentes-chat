import { type ReactNode, type Ref, useState } from "react";
import { StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { LayoutAnimationConfig } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RefreshControl } from "@/ui";
import { DRAG_DISMISS, KeyboardBar, TOOLBAR_HEIGHT } from "@/ui/auth/AuthScaffold";
import { BUTTON_SIZES } from "@/ui/Button";
import { dockRoom } from "@/ui/dock-shape";
import { NavBarScrim } from "@/ui/navigation";
import type { Grows } from "@/ui/near-end";
import { PageFoot } from "@/ui/PageFoot";
import { ReadableColumn } from "@/ui/ReadableColumn";
import { SPACE } from "@/ui/rhythm";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { closeWaitingRows } from "@/ui/swipe-open";
import { os } from "@/ui/Text";
import { useNearEnd } from "@/ui/useNearEnd";
import { useColors } from "./hooks";
import { PaperAnchor, PaperBar, type PaperBarEnd, PaperHead, type TitleSwitch, usePaper } from "./PaperPage";
import { FocusLive } from "./parts";

/** Between a focused field and the keyboard, or what rides it, when the page scrolls it into view. */
const FIELD_CLEARANCE = SPACE[6];

export interface PaperScreenProps extends PaperBarEnd {
  /** What the page is about. Empty while that isn't known: then the page starts right under the bar. */
  title: string;
  /** The title names one of several, and a press on it lists them. */
  switcher?: TitleSwitch | undefined;
  /** Whose it is or where it stands (a role's name, a channel, a skill's version), under the title. */
  subtitle?: string | undefined;
  /** Its facts (`PageChip`), under the title too. */
  chips?: ReactNode;
  /** A pull reads the page again (`usePullRefresh`). */
  pull?: { refreshing: boolean; onRefresh: () => void } | undefined;
  /** A list that holds a few rows and takes more each time its end comes near. */
  grows?: Grows;
  /** The page's one action, at its foot over the keyboard (`PageFoot`). */
  foot?: ReactNode;
  /** The glass at the page's foot (`Dock`), and the room the page and a field it writes in keep for it: 0 while it says
   * no shape. */
  dock?: ReactNode;
  dockHeight?: number;
  /** A form of several fields: iOS's ‹ › and Done over the keyboard (`KeyboardBar`). `done`: Done alone, for one field
   * whose keys have no return (a number pad). */
  toolbar?: boolean | "done";
  /** To take the page back to its top (`scrollTo`). */
  scroll?: Ref<KeyboardAwareScrollViewRef>;
  /** Something in it is held and moved: the page keeps still under the finger. */
  still?: boolean;
  /** One text longer than the window is written in it, and the page follows its caret alone: Android shows a field that
   * takes the keyboard from its top, which took the line one touched out of sight. Once the keyboard goes, the page
   * stays where the writing was. */
  longField?: boolean;
  onScrollBeginDrag?: () => void;
  /** The content came to rest after a scroll (let go without a glide, or at the glide's end). */
  onScrollEnd?: () => void;
  children?: ReactNode;
}

/**
 * A page (ADR 0339) whose content simply scrolls: its title large among it, said small in the bar once it went under
 * it, the rows and cards after it, and at its foot the one action it has (`foot`) or its glass (`dock`). What most
 * screens of the app are: one with a list too long to be drawn whole, or that scrolls its own way, is made of the same
 * parts (`usePaper`, `PaperHead`, `PaperBar`).
 *
 * A focused field scrolls clear of the keyboard on both systems (the keyboard library's scroll view: with its provider
 * on, Android no longer resizes the window by itself), and a drag down the page takes the keyboard with it. What is
 * there as the screen opens doesn't fade in; what loads while it is watched does (`Loaded`). On a large screen the
 * content keeps to the readable column (ADR 0212).
 */
export function PaperScreen({
  title,
  switcher,
  subtitle,
  chips,
  actions,
  action,
  right,
  pull,
  grows,
  foot,
  dock,
  dockHeight = 0,
  toolbar = false,
  scroll,
  still = false,
  longField = false,
  onScrollBeginDrag,
  onScrollEnd,
  children,
}: PaperScreenProps) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { paper, onScroll } = usePaper();
  const { onLayout, onContentSizeChange } = useNearEnd(paper.y, grows);
  const [footHeight, setFootHeight] = useState<number>(BUTTON_SIZES.md.height);
  const keys = toolbar ? TOOLBAR_HEIGHT : 0;
  const stands = foot ? footHeight : dockHeight;
  return (
    <View style={[styles.page, { backgroundColor: c.bg }]}>
      <FocusLive>
        <KeyboardAwareScrollView
          {...(scroll ? { ref: scroll } : {})}
          style={styles.page}
          scrollEnabled={!still}
          scrollsChildToFocus={!longField}
          disableScrollOnKeyboardHide={longField}
          onScroll={onScroll}
          onLayout={onLayout}
          onContentSizeChange={onContentSizeChange}
          onScrollBeginDrag={() => {
            closeWaitingRows();
            onScrollBeginDrag?.();
          }}
          onScrollEndDrag={onScrollEnd}
          onMomentumScrollEnd={onScrollEnd}
          bottomOffset={keys + stands + FIELD_CLEARANCE}
          extraKeyboardSpace={keys}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={DRAG_DISMISS}
          showsVerticalScrollIndicator={SCROLL_BARS}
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
          contentContainerStyle={{ paddingBottom: stands ? dockRoom(os, insets.bottom, stands) : insets.bottom + END }}
        >
          {title ? (
            <PaperHead paper={paper} title={title} switcher={switcher} line={subtitle} chips={chips} />
          ) : (
            <View style={{ height: paper.bar }}>
              <PaperAnchor />
            </View>
          )}
          <View style={styles.body}>
            <LayoutAnimationConfig skipEntering>
              <ReadableColumn>{children}</ReadableColumn>
            </LayoutAnimationConfig>
          </View>
        </KeyboardAwareScrollView>
      </FocusLive>
      <PaperBar paper={paper} title={title} actions={actions} action={action} right={right} />
      {foot ? (
        <PageFoot bar={keys} height={footHeight} onHeight={setFootHeight}>
          {foot}
        </PageFoot>
      ) : (
        <>
          {dock && stands ? null : <NavBarScrim color={c.bg} />}
          {dock}
        </>
      )}
      {toolbar ? <KeyboardBar arrows={toolbar !== "done"} /> : null}
    </View>
  );
}

/** Under the last row of a page with nothing at its foot. */
const END = SPACE[8];

const styles = StyleSheet.create({
  page: { flex: 1 },
  // Under the title or its chips, before what comes first: a group's name brings its own room over it.
  body: { paddingTop: SPACE[2] },
});
