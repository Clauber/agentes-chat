import { busyWidgets, type Dashboard, useDashboards, type Widget } from "@agenteschat/client";
import { mayAsk } from "@agenteschat/client/lib/audience";
import { isGone } from "@agenteschat/client/lib/errors";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import Animated from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import { DOCK, Dock, EmptyState, type HeaderAction, SCREEN_X, useFontScale, usePulse, useReducedMotion } from "@/ui";
import { FADE_OUT, MOVES_WITH } from "@/ui/entrances";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { useAskGlass } from "../shared/AskGlass";
import { FirstUse, LoadFailed } from "../shared/FirstUse";
import { useColors, useDirectory, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { pickOne } from "../shared/PickerSheet";
import { Loaded } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { useSayToAgent } from "../shared/useSayToAgent";
import { BoardProposal } from "./BoardProposal";
import { keepLastBoard, lastBoardOf, useBoard, useWidgetMode } from "./hooks";
import { mosaicRuns, snapHeight } from "./kinds";
import {
  boardChoices,
  boardKeeper,
  boardRoute,
  boardToOpen,
  HOME,
  newWidgetHref,
  SEEN_ICON,
  stripCardHeight,
  widgetsInOrder,
} from "./logic";
import { useBoardMenu } from "./menu";
import { NewBoardTray } from "./NewBoardTray";
import { WidgetPeek } from "./WidgetPeek";
import { WIDGET_CORNERS } from "./WidgetView";

/** While a widget is being built or updated, the board is asked again this often (events usually come first). */
const BUSY_POLL_MS = 15_000;

/** What comes after the boards in that list. */
const NEW = "new";

/**
 * Dashboards (ADR 0135, 0339): one board at a time, as that is what people look at. Its name is the page's title, and a
 * press on it lists the others, each led by a mark of who sees it, and a new one at the end: the one picked takes this
 * one's place. With no `id` it opens on the board last looked at here (`home`: My Home, made the first time).
 *
 * Its widgets stand on two columns, one half the board wide or more on a row of its own. The glass at its foot asks
 * about the numbers: whoever keeps all of them, else the right hand. "+" adds a widget, and the bar's menu holds what
 * is done to the board.
 */
export function BoardScreen({ id }: { id?: string }) {
  return (
    <SheetHostProvider>
      <Boards first={id ?? null} />
    </SheetHostProvider>
  );
}

function Boards({ first }: { first: string | null }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const dir = useDirectory();
  const sheet = useSheet();
  const list = useDashboards(orgId);
  const boards = list.data?.dashboards;
  const choices = useMemo(() => boardChoices(boards ?? []), [boards]);
  const [last] = useState(() => lastBoardOf(orgId));
  const [chosen, setChosen] = useState(first);
  const id = chosen ?? boardToOpen(list.data, last, list.isError);
  const { board, error, refetch } = useBoard(id);
  const pull = usePullRefresh(() => Promise.allSettled([refetch(), list.refetch()]));
  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const show = (next: string) => {
    setChosen(next);
    page.current?.scrollTo({ y: 0, animated: false });
  };

  const at = board ? boardRoute(board) : null;
  const home = (at ?? id) === HOME;
  useEffect(() => {
    if (at) keepLastBoard(orgId, at);
  }, [orgId, at]);
  const busy = board ? busyWidgets(board.widgets).length > 0 : false;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void refetch(), BUSY_POLL_MS);
    return () => clearInterval(timer);
  }, [busy, refetch]);

  const makes = !org?.deletion;
  const make = () =>
    sheet.open(
      <NewBoardTray
        onMade={(made) => {
          show(made);
          sheet.close();
        }}
      />,
    );
  const change = async () => {
    const picked = await pickOne({
      title: t("dashboards.switch"),
      value: at ?? id,
      acts: true,
      options: [
        ...choices.map(({ id: key, title, seen }) => ({
          key,
          label: title ?? t("dashboards.home"),
          leading: { kind: "icon" as const, name: SEEN_ICON[seen] },
        })),
        ...(makes
          ? [
              {
                key: NEW,
                label: t("dashboards.new"),
                leading: { kind: "icon" as const, name: "plus" as const },
                section: "",
              },
            ]
          : []),
      ],
    });
    if (picked === NEW) make();
    else if (picked && picked !== at) show(picked);
  };

  const title = home
    ? t("dashboards.home")
    : (board?.title ?? choices.find((c) => c.id === id)?.title ?? t("dashboards.title"));
  const owner = board?.owner && board.audience !== "private" && !board.mine ? board.owner.name : null;
  const more = useBoardMenu(board, show);
  const any = Boolean(board?.widgets.length);
  const add = () => router.push(newWidgetHref(at ?? HOME));
  const actions: HeaderAction[] = [
    // On an empty one, adding the first widget is the page's own button.
    ...(board?.canEdit && any
      ? [{ icon: "plus" as const, sf: "plus" as const, label: t("widgets.add.label"), onPress: add }]
      : []),
    ...(more ? [more] : []),
  ];

  const keeper = boardKeeper(board?.widgets ?? []);
  const asked = [keeper ? dir.agentById.get(keeper) : undefined, rightHandOf(dir.agents)].find(
    (a) => a && mayAsk(org, a),
  );
  const say = useSayToAgent();
  const ask = useAskGlass({
    agent: any ? asked : null,
    hint: t("mobile.dashboards.ask"),
    keep: `ask:board:${board?.id ?? ""}`,
    send: (text) => say(asked?.id ?? "", t("mobile.dashboards.askAbout", { name: title, text })),
  });
  const glass = ask ? (ask.shape ?? ask.rest()) : null;

  return (
    <PaperScreen
      title={title}
      subtitle={board?.about || (owner ? t("dashboards.meta.by", { name: owner }) : undefined)}
      switcher={
        choices.length > 1 || makes ? { label: t("dashboards.switch"), onPress: () => void change() } : undefined
      }
      pull={pull}
      scroll={page}
      actions={actions}
      dock={<Dock shape={glass} />}
      dockHeight={glass ? DOCK.height : 0}
    >
      <View style={styles.in}>
        {board ? (
          <Loaded key={board.id}>
            <Shown board={board} onAdd={add} />
          </Loaded>
        ) : isGone(error) ? (
          <EmptyState
            size="page"
            icon="search"
            title={t("mobile.notFound.title")}
            subtitle={t("dashboards.errors.notFound")}
          />
        ) : error ? (
          <LoadFailed size="page" error={error} onRetry={() => void refetch()} />
        ) : (
          <BoardBones />
        )}
      </View>
    </PaperScreen>
  );
}

/** What a board holds: an agent's ask to show it to more people, then its widgets, or how to add the first one. */
const Shown = memo(function Shown({ board, onAdd }: { board: Dashboard; onAdd: () => void }) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const { canEdit, widgets, proposal } = board;
  const where = boardRoute(board);
  const runs = useMemo(
    () => mosaicRuns(widgetsInOrder(widgets).map((widget) => ({ w: widget.layout.w, widget }))),
    [widgets],
  );
  const cell = ({ widget }: { widget: Widget }) => (
    <MosaicCell key={widget.id} widget={widget} canEdit={canEdit} board={where} />
  );
  return (
    <View style={styles.parts}>
      {proposal?.canDecide ? (
        <Animated.View exiting={reduced ? undefined : FADE_OUT}>
          <BoardProposal board={board} />
        </Animated.View>
      ) : null}
      {widgets.length === 0 ? (
        <FirstUse place="board" acts={canEdit} label={t("widgets.add.label")} onPress={onAdd} />
      ) : (
        <Animated.View layout={reduced ? undefined : MOVES_WITH} style={styles.grid}>
          {runs.map((run) =>
            "wide" in run ? (
              cell(run.wide)
            ) : (
              <View key={[...run.left, ...run.right].map((x) => x.widget.id).join("+")} style={styles.row}>
                <View style={styles.column}>{run.left.map(cell)}</View>
                <View style={styles.column}>{run.right.map(cell)}</View>
              </View>
            ),
          )}
        </Animated.View>
      )}
    </View>
  );
});

/** Between the widgets, across and down. */
const GAP = SPACE[3];

/**
 * A widget on the board's mosaic: as tall as what it shows, up to the board's next step, so neighbors that nearly
 * match end on one line (their agent's feet side by side). Measured once as it is, then held at its step; measured
 * again when what it shows changes.
 */
function MosaicCell({ widget: w, board, canEdit }: { widget: Widget; board: string; canEdit: boolean }) {
  const { mode, setMode } = useWidgetMode(w.id);
  const key = `${mode}|${w.status}|${w.refreshedAt ?? ""}|${w.layout.w}|${w.layout.h}`;
  const [snap, setSnap] = useState<{ key: string; height: number } | null>(null);
  const held = snap?.key === key ? snap.height : undefined;
  return (
    <View
      style={held ? { minHeight: held } : null}
      onLayout={(e) => {
        if (held) return;
        const height = snapHeight(Math.round(e.nativeEvent.layout.height), GAP);
        setSnap((was) => (was?.key === key && was.height === height ? was : { key, height }));
      }}
    >
      <WidgetPeek widget={w} canEdit={canEdit} board={board} boardMode={mode} onModeChange={setMode} />
    </View>
  );
}

/** A board on its way: widgets of the usual sizes, so nothing jumps as its own come. */
function BoardBones() {
  const c = useColors();
  const pulse = usePulse();
  const height = stripCardHeight(useFontScale());
  const bone = [WIDGET_CORNERS, { height, backgroundColor: c.plate }];
  return (
    <Animated.View
      style={[styles.grid, pulse]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={bone} />
      <View style={styles.row}>
        <View style={[styles.column, bone]} />
        <View style={[styles.column, bone]} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  in: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[4] },
  parts: { gap: SPACE[4] },
  grid: { gap: GAP },
  // Two columns of half widgets, each as tall as its own widgets: a mosaic, never a row stretched to its tallest.
  row: { flexDirection: "row", alignItems: "flex-start", gap: GAP },
  column: { flex: 1, minWidth: 0, gap: GAP },
});
