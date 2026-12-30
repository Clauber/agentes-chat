import type { Dashboard, Widget } from "@agenteschat/client";
import {
  type BoardItem,
  boardItems,
  layoutOf,
  resizeItem,
  useBuildOnceAi,
  useRefreshWidget,
  useSaveLayout,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { Button, cx, MenuItem, MenuSeparator, MoreMenu, WidgetCard } from "@agenteschat/ui";
import { layoutToSize, sizeText, sizeToLayout, WIDGET_SIZES, type WidgetSize } from "@agenteschat/ui/widgets/spec";
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNow } from "@/hooks/useNow";
import { type GridMove, useGridDrag } from "@/lib/grid-drag";
import { useToast } from "@/lib/toast";
import { AllowWidgetDialog } from "./AllowWidgetDialog";
import { EditWidgetDialog } from "./EditWidgetDialog";
import { useBoardLabels, useWidgetCardParts, widgetTitle } from "./parts";
import { RemoveWidgetDialog } from "./RemoveWidgetDialog";
import { useWidgetMode } from "./WidgetMode";
import "./widgets.css";

/** The grip of a card in Organize: the board's drag on it (Space or Enter picks the card up, the arrows move it). */
export type GripProps = ButtonHTMLAttributes<HTMLButtonElement> & { "data-grip"?: string };

export interface WidgetBoardProps {
  orgId: string;
  board: Dashboard;
  /** "Organize": drag to reorder, cycle the size, remove. */
  arranging: boolean;
  onOpen: (widgetId: string) => void;
  /** The widget whose panel is open: it keeps its look on while the board rests (ADR 0324 §3). */
  openId?: string | null;
}

/**
 * A board's grid (ADR 0135 §23): fixed cells, 8 columns and rows 120 high, each widget `w` × `h` of them (2×2 up to
 * 8×4). A card is as big as its cells, never as what it holds, so cards side by side line up whatever they say; a
 * widget is added from the header's "+", not from a tile on the board. Each card has Update now and its menu (Open,
 * Update now, Edit widget, Ask for a change, Remove), a failure's Resolve, and in Organize: drag with a mouse or a
 * finger (`useGridDrag`: the card lifts, the others slide out of its way, a pixel well marks where it lands), the
 * grip's keys, the size menu, remove. Every change is saved at once (`useSaveLayout`, optimistic) and the cells slide
 * to their new places; a remove asks first (`RemoveWidgetDialog`).
 */
export function WidgetBoard({ orgId, board, arranging, onOpen, openId = null }: WidgetBoardProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const save = useSaveLayout(orgId);
  const [removing, setRemoving] = useState<Widget | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = board.canEdit && editingId ? board.widgets.find((w) => w.id === editingId && !w.draft) : null;
  const now = useNow(60_000);
  const helpId = useId();
  const items = boardItems(board.widgets);
  const fresh = useArrivals(board.widgets);
  const editable = board.canEdit;
  const organizing = arranging && editable;

  const failed = (e: unknown) => toast.show(errorText(t, e, i18n.language), "error");
  const commit = (next: BoardItem[]) =>
    save.mutate({ dashboardId: board.id, home: board.kind === "home", ...layoutOf(next) }, { onError: failed });
  const nameOf = (item: BoardItem) => widgetTitle(t, item.widget);
  const grid = useGridDrag<BoardItem>({
    items,
    enabled: organizing,
    onDrop: ({ order }: GridMove) => {
      const byId = new Map(items.map((x) => [x.id, x]));
      const next = order.flatMap((id) => byId.get(id) ?? []);
      if (next.length !== items.length) return false;
      commit(next);
      return true;
    },
    words: {
      picked: (x) => t("widgets.organize.picked", { title: nameOf(x) }),
      moved: (x, position, total) => t("widgets.organize.moved", { title: nameOf(x), position, total }),
      dropped: (x, position, total) => t("widgets.organize.dropped", { title: nameOf(x), position, total }),
      canceled: (x) => t("widgets.organize.canceled", { title: nameOf(x) }),
    },
  });
  /** The cards in the order on screen (a move waiting for the data counts). */
  const shown = grid.entries.flatMap((e) => (e.kind === "item" ? [e.item] : []));
  const gripOf = (item: BoardItem): GripProps => ({
    ...grid.grip(item),
    "aria-describedby": helpId,
    "aria-roledescription": t("widgets.organize.role"),
  });

  const cell = (item: BoardItem, state: "hidden" | "landing" | "picked" | undefined, child: ReactNode) => (
    <div
      key={item.id}
      className={cx("wb-cell", state === "picked" && "is-picked")}
      data-w={item.w}
      data-h={item.h}
      data-item={item.id}
      data-slot={item.id}
      hidden={state === "hidden" || undefined}
      data-landing={state === "landing" || undefined}
      {...grid.cell(item)}
    >
      {child}
    </div>
  );

  return (
    <>
      {organizing && (
        <>
          <p id={helpId} className="ac-visually-hidden">
            {t("widgets.organize.help")}
          </p>
          <p className="ac-visually-hidden" aria-live="assertive">
            {grid.live}
          </p>
        </>
      )}
      <div
        ref={grid.root}
        className="wgrid"
        data-arrange={organizing || undefined}
        data-moving={grid.active || undefined}
      >
        {grid.entries.map((entry) => {
          if (entry.kind === "spot")
            return (
              <div
                key={entry.key}
                className="wb-spot"
                data-spot
                data-w={entry.w}
                data-h={entry.h}
                style={entry.style}
                aria-hidden="true"
              />
            );
          const { item, state } = entry;
          return cell(
            item,
            state,
            <BoardWidget
              orgId={orgId}
              widget={item.widget}
              boardKind={board.kind}
              editable={editable}
              organizing={organizing}
              grip={organizing ? gripOf(item) : undefined}
              isNew={fresh.has(item.id)}
              open={openId === item.id}
              now={now}
              onOpen={() => onOpen(item.id)}
              onEdit={() => setEditingId(item.id)}
              onSize={(size) => {
                grid.animateNext();
                commit(resizeItem(shown, item.id, sizeToLayout(size)));
              }}
              onRemove={() => setRemoving(item.widget)}
            />,
          );
        })}
      </div>
      {editing && (
        <EditWidgetDialog key={editing.id} orgId={orgId} widget={editing} onClose={() => setEditingId(null)} />
      )}
      <RemoveWidgetDialog
        orgId={orgId}
        widget={removing}
        boardKind={board.kind}
        onClose={() => setRemoving(null)}
        onRemoving={() => grid.animateNext()}
      />
    </>
  );
}

/** One widget on the board, with its agent's name and color, its actions and its footer. */
function BoardWidget({
  orgId,
  widget,
  boardKind,
  editable,
  organizing,
  grip,
  isNew,
  open,
  now,
  onOpen,
  onEdit,
  onSize,
  onRemove,
}: {
  orgId: string;
  widget: Widget;
  boardKind: Dashboard["kind"];
  editable: boolean;
  organizing: boolean;
  grip?: GripProps;
  isNew: boolean;
  /** Its panel is open. */
  open: boolean;
  now: number;
  onOpen: () => void;
  onEdit: () => void;
  onSize: (size: WidgetSize) => void;
  onRemove: () => void;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const refresh = useRefreshWidget(orgId);
  useBuildOnceAi(orgId, widget, editable);
  const update = () =>
    refresh.mutate(widget.id, { onError: (e) => toast.show(errorText(t, e, i18n.language), "error") });
  const [allowing, setAllowing] = useState(false);
  // A refresh that waits stands still: Update now on it goes on now, or says why it can't.
  const { name, color, status, ...parts } = useWidgetCardParts(widget, {
    now,
    resolving: refresh.isPending,
    onResolve: editable ? update : undefined,
    onAllow: editable ? () => setAllowing(true) : undefined,
  });
  const busy = status === "building" || status === "updating" || refresh.isPending;
  const { mode, setMode } = useWidgetMode(widget.id);
  const size = layoutToSize(widget.layout);
  const board = useBoardLabels();
  const removeLabel = t(boardKind === "home" ? "widgets.menu.removeHome" : "widgets.menu.removeBoard");
  return (
    <>
      <WidgetCard
        className={cx(isNew && "wg--new")}
        data-widget={widget.id}
        title={widgetTitle(t, widget)}
        spec={widget.spec}
        status={status}
        color={color}
        size={{ w: widget.layout.w, h: widget.layout.h }}
        locale={i18n.language}
        {...parts}
        boardMode={mode}
        on={open}
        onOpen={onOpen}
        board={board}
        actions={
          <>
            {editable && (
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                icon="refresh"
                aria-label={t("widgets.menu.refresh")}
                title={t("widgets.menu.refresh")}
                disabled={busy}
                onClick={update}
              />
            )}
            <MoreMenu label={t("widgets.menu.label")}>
              <MenuItem icon="expand" onSelect={onOpen}>
                {t("widgets.menu.open")}
              </MenuItem>
              <MenuItem icon="fillColor" onSelect={() => setMode(mode === "clean" ? "colorful" : "clean")}>
                {t(mode === "clean" ? "widgets.panel.showColor" : "widgets.panel.showClean")}
              </MenuItem>
              {editable && !widget.draft && (
                <MenuItem icon="edit" onSelect={onEdit}>
                  {t("widgets.panel.edit")}
                </MenuItem>
              )}
              {editable && (
                <MenuItem icon="refresh" disabled={busy} onSelect={update}>
                  {t("widgets.menu.refresh")}
                </MenuItem>
              )}
              {editable && (
                <MenuItem icon="message" onSelect={onOpen}>
                  {t("widgets.menu.change", { name })}
                </MenuItem>
              )}
              {editable && <MenuSeparator />}
              {editable && (
                <MenuItem icon="trash" danger onSelect={onRemove}>
                  {removeLabel}
                </MenuItem>
              )}
            </MoreMenu>
          </>
        }
        organize={
          organizing
            ? {
                sizeLabel: t("widgets.organize.size"),
                size,
                sizeText: sizeText(size),
                sizes: SIZE_CHOICES,
                removeLabel,
                dragLabel: t("widgets.organize.drag"),
                onSize: (next) => {
                  if (next !== size) onSize(next as WidgetSize);
                },
                onRemove,
                grip,
              }
            : null
        }
      />
      <AllowWidgetDialog orgId={orgId} widget={widget} open={allowing} onClose={() => setAllowing(false)} />
    </>
  );
}

/** Organize's size menu: every size a widget takes (ADR 0135 §23), as it reads and as it sits on the board. */
const SIZE_CHOICES = WIDGET_SIZES.map((value) => ({ value, label: sizeText(value), ...sizeToLayout(value) }));

/** Widgets that arrived after the board first drew (they grow in once). */
function useArrivals(widgets: readonly Widget[]): Set<string> {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const ids = widgets.map((w) => w.id).join(",");
  useEffect(() => {
    const now = new Set(ids ? ids.split(",") : []);
    if (!seen.current) {
      seen.current = now;
      return;
    }
    const added = [...now].filter((id) => !seen.current?.has(id));
    seen.current = now;
    if (!added.length) return;
    setFresh((s) => new Set([...s, ...added]));
    const timer = setTimeout(() => setFresh((s) => new Set([...s].filter((id) => !added.includes(id)))), 600);
    return () => clearTimeout(timer);
  }, [ids]);
  return fresh;
}
