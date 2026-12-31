import type { IssueStatus, UnreadTask } from "@agenteschat/client";
import { NO_PROJECT } from "@agenteschat/client/lib/issue-projects";
import { Fragment, type Ref, useImperativeHandle, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, type ScrollViewInstance, StyleSheet, View } from "react-native";
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig, LinearTransition } from "react-native-reanimated";
import { SCREEN_X, Text, useReducedMotion } from "@/ui";
import { router } from "@/ui/navigation";
import { useContentWidth, useReadableSide } from "@/ui/pane";
import { SPACE } from "@/ui/rhythm";
import type { BoardColumn } from "./logic";
import { BoardCard, ColumnHeader, useColumnLabel } from "./parts";

/** Cards whose agent moves (a long column stays light). */
const LIVE_CARDS = 8;
const COLUMN_GAP = SPACE[3];
/** How much of the next column shows at the edge, past the air between the two. */
const PEEK = 29;

/** Takes the board to one of its stages. */
export interface BoardPager {
  go: (stage: IssueStatus) => void;
}

/**
 * Tarefas as a board: the stages side by side, one column a swipe wide with the next one's edge in sight, under the
 * words that name them (the screen's, which say the one in front and take the pager to another). A column is as long as
 * its cards and the page scrolls them with its title.
 */
export function TaskBoard({
  board,
  rows,
  mayNew,
  project,
  unread,
  onStage,
  ref,
}: {
  board: BoardColumn[];
  /** Cards of a column drawn so far. */
  rows: number;
  mayNew: boolean;
  /** The project filter: "" for every task. */
  project: string;
  unread: ReadonlyMap<string, UnreadTask>;
  /** The stage in front, as a swipe changes it. */
  onStage: (stage: IssueStatus) => void;
  ref?: Ref<BoardPager>;
}) {
  // The width the pager lays out in: the readable column on a large screen (ADR 0212), the pane's in a split; the
  // window's on a phone.
  const width = useContentWidth() - 2 * useReadableSide() - SCREEN_X - PEEK - COLUMN_GAP;
  const step = width + COLUMN_GAP;
  const pager = useRef<ScrollViewInstance>(null);
  // Where the pager is on its way to, so the columns it passes don't light up.
  const going = useRef<number | null>(null);
  const onPagerScroll = (x: number) => {
    const at = Math.max(0, Math.min(board.length - 1, Math.round(x / step)));
    const stage = board[at]?.stage;
    if (going.current === null) {
      if (stage) onStage(stage);
    } else if (at === going.current && Math.abs(x - at * step) < 1) going.current = null;
  };
  useImperativeHandle(ref, () => ({
    go: (stage) => {
      const index = board.findIndex((b) => b.stage === stage);
      if (index < 0) return;
      going.current = index;
      onStage(stage);
      pager.current?.scrollTo({ x: index * step, animated: true });
    },
  }));
  return (
    <ScrollView
      ref={pager}
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={step}
      decelerationRate="fast"
      disableIntervalMomentum
      contentContainerStyle={styles.pager}
      scrollEventThrottle={32}
      onScrollBeginDrag={() => {
        going.current = null;
      }}
      onScroll={(e) => onPagerScroll(e.nativeEvent.contentOffset.x)}
    >
      {board.map((b) => (
        <Column key={b.stage} column={b} rows={rows} width={width} mayNew={mayNew} project={project} unread={unread} />
      ))}
    </ScrollView>
  );
}

/** A stage's column: its cards (under its board columns' headers where the board is customized), or that it's empty. */
function Column({
  column: b,
  rows,
  width,
  mayNew,
  project,
  unread,
}: {
  column: BoardColumn;
  rows: number;
  width: number;
  mayNew: boolean;
  project: string;
  unread: ReadonlyMap<string, UnreadTask>;
}) {
  const { t } = useTranslation();
  const columnLabel = useColumnLabel();
  // A task that moves to another stage while the person watches leaves this column and fades into its new one;
  // the rest slide into place. The cards there when the board loads don't each fade.
  const reduced = useReducedMotion();
  const fade = reduced ? {} : { entering: FadeIn.duration(160), exiting: FadeOut.duration(120) };
  const layout = reduced ? undefined : LinearTransition.duration(220);
  const newIn = (column: string) => () =>
    router.push({
      pathname: "/issues/new",
      params: { column, ...(project && project !== NO_PROJECT ? { project } : {}) },
    });
  let card = 0;
  return (
    <View style={[styles.column, { width }]}>
      <LayoutAnimationConfig skipEntering>
        {b.groups.length === 0 ? (
          <Animated.View {...fade}>
            <Text variant="subhead" tone="muted" style={styles.none}>
              {t("mobile.issues.columnEmpty")}
            </Text>
          </Animated.View>
        ) : null}
        {b.groups.map((g) =>
          card >= rows ? null : (
            <Fragment key={g.key}>
              {b.showColumns && g.column ? (
                <ColumnHeader
                  label={columnLabel(g.column)}
                  count={g.items.length}
                  {...(mayNew && g.column.stage === "todo" ? { onNew: newIn(g.column.id) } : {})}
                />
              ) : null}
              {g.items.map((i) => {
                card += 1;
                const counts = unread.get(i.id);
                return card > rows ? null : (
                  <Animated.View key={i.id} {...fade} layout={layout}>
                    <BoardCard
                      issue={i}
                      live={card <= LIVE_CARDS}
                      project={project === ""}
                      mentions={counts?.mentions ?? 0}
                      unread={counts?.unread ?? 0}
                    />
                  </Animated.View>
                );
              })}
            </Fragment>
          ),
        )}
      </LayoutAnimationConfig>
    </View>
  );
}

const styles = StyleSheet.create({
  // Edge to edge: the columns slide under the screen's sides, the first one where the page's cards start. Each column
  // is as long as its own cards.
  pager: { paddingStart: SCREEN_X, paddingEnd: PEEK, paddingTop: SPACE[4], gap: COLUMN_GAP, alignItems: "flex-start" },
  column: { gap: SPACE[3] },
  // Under the stage's word, where the page's own words start.
  none: { paddingHorizontal: SPACE[1], paddingVertical: SPACE[2] },
});
