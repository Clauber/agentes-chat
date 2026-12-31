import { type LiveRoom, useLivePeers } from "@agenteschat/client";
import type { PeerState } from "@agenteschat/live/awareness";
import { parseA1Range, sheetLocale } from "@agenteschat/live/spreadsheet";
import { useIsFocused } from "expo-router";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DOCK, Dock, GlassTabs, haptics, useToast } from "@/ui";
import { usePushEnded } from "../../shared/hooks";
import { useLatest } from "../../shared/parts";
import { useSheet } from "../../shared/SheetHost";
import { CHOSEN_H } from "../shared/ChosenGlass";
import { FileChips } from "../shared/FileChips";
import { setFollowing } from "../shared/follow";
import { Lead } from "../shared/Lead";
import { useLiveActions } from "../shared/LiveBar";
import { usePeerLook } from "../shared/peers";
import type { LiveFile } from "../shared/useLiveFile";
import { useFileDock } from "../talk/FileDock";
import { useRevealHere } from "../talk/hooks";
import { CellsGlass, type CellWriter, chosenShape, WritingGlass, writingShape } from "./CellGlass";
import { CellWords } from "./CellWords";
import { aboutCells, chosenWords, placeName, takesNumber, toSum } from "./cell-acts";
import { boxLabel, type CellProblem, cellLabel, commitCell } from "./edit";
import type { GridBox } from "./grid-view";
import { type LiveLayout, liveGridLayout } from "./model";
import { Grid, type GridPeer } from "./SheetGrid";
import { SheetPaper } from "./SheetPaper";
import {
  beside,
  type CellIds,
  cellAt,
  choiceNow,
  chosenIn,
  type GridSelection,
  heardBox,
  idsAt,
  isOneCell,
  pinChoice,
  placeOf,
  sameChoice,
  toldBox,
} from "./selection";
import type { SheetCamera } from "./sheet-camera";
import { useCellActs } from "./useCellActs";
import { useSheetActs } from "./useSheetActs";
import { type OpenSheet, useSheetCells } from "./useSheetCells";

/** The cell one writes in, which stays that one whatever others put in before it. */
interface Written extends CellIds {
  sheet: string;
  /** What it held as the writing began, and whether that is a number. */
  words: string;
  number: boolean;
}

/**
 * A spreadsheet on the phone (ADR 0196, ADR 0339), on its page (`SheetPaper`). A tap chooses a cell and a second one
 * writes in it, in the glass at the foot, over the keyboard; a hold says what may be done to it. The glass says what the
 * chosen cells hold or come to, and asks the file's agent about them.
 */
export function SheetPage({ id, file }: { id: string; file: LiveFile }) {
  const { live, detail, title, room } = file;
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const trays = useSheet();
  const locale = useMemo(() => sheetLocale(i18n.language || "en"), [i18n.language]);
  const edits = room !== null && live.mode === "edit";
  const { tabs, sheet, chosen, open, choose } = useSheetCells(room, locale);

  // ── Going around in it ─────────────────────────────────────────────────────────────────────────────────────────
  const [reveal, setReveal] = useState<{ box: GridBox; n: number } | null>(null);
  const bring = (box: GridBox) => setReveal((was) => ({ box, n: (was?.n ?? 0) + 1 }));
  const show = (on: GridSelection, layout?: LiveLayout) => {
    choose(on, layout);
    bring(on.box);
  };
  /** They look around by themselves. */
  const alone = useLatest(() => setFollowing(id, null));

  // ── Writing in a cell ──────────────────────────────────────────────────────────────────────────────────────────
  const [held, setHeld] = useState<Written | null>(null);
  const cell = useRef<CellWriter>(null);
  const [tall, setTall] = useState(0);
  const written = edits && held && held.sheet === sheet?.id ? held : null;
  /** Where that cell is by now. */
  const at = written && sheet && placeOf(sheet.layout, written);
  const lost = held !== null && !at;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it is lost.
  useEffect(() => {
    if (!lost) return;
    setHeld(null);
    if (edits) toast({ title: t("live.slides.errors.notFound"), icon: "x" });
  }, [lost]);
  const begin = (on: GridSelection) => {
    const ids = edits && sheet && idsAt(sheet.layout, on);
    if (!ids) return;
    const { source } = sheet;
    alone();
    setTall(0);
    setHeld({
      ...ids,
      sheet: sheet.id,
      words: source.input(on.row, on.col),
      number: takesNumber(source, on.row, on.col),
    });
    bring(on.box);
  };
  /** Goes by the document, not by what is drawn of it: that is a moment behind. */
  const write = useLatest((words: string, dry?: boolean): CellProblem | null => {
    if (!room || !edits || !held) return null;
    const to = placeOf(liveGridLayout(room.doc, held.sheet), held);
    if (!to) return null;
    const went = commitCell(room.doc, { sheet: held.sheet, ...to }, words, locale, dry);
    return went.ok ? null : went.problem;
  });
  /** On to another cell with the keyboard up: what that one holds, null where there is none. */
  const goOn = (to: (layout: LiveLayout, from: { row: number; col: number }) => GridSelection | null) => {
    if (!room || !held) return null;
    const layout = liveGridLayout(room.doc, held.sheet);
    const from = placeOf(layout, held);
    const next = from && to(layout, from);
    const ids = next && idsAt(layout, next);
    if (!ids) return null;
    setHeld({ ...held, ...ids });
    show(next, layout);
    return room.engine().input(held.sheet, ids.row, ids.col, locale);
  };
  /** Writing ends first, what was typed in its cell. Not when it can't be read: it stays, with its reason. */
  const leaves = (then: () => void) => {
    if (written && cell.current) cell.current.leaves(then);
    else then();
  };

  // ── What is asked of it ────────────────────────────────────────────────────────────────────────────────────────
  const name = tabs.find((tab) => tab.id === sheet?.id)?.name ?? "";
  // Its words say what the Drive knows of the file until the file itself is here. With several sheets, what one asks is
  // about the one in sight.
  const talk = useFileDock(detail, {
    edits: room ? edits : detail?.myAccess !== "view",
    inSight: sheet && tabs.length > 1 ? { label: name, sheet: sheet.id } : null,
  });
  const menu = useCellActs({ sheet, locale, edits, talk, onMade: show });
  const goTo = (to: string, then?: () => void) =>
    leaves(() => {
      alone();
      open(to);
      then?.();
    });
  const acts = useSheetActs({ tabs, sheet: edits ? sheet : null, onOpen: goTo });
  const onName = useLatest((tab: string) => leaves(() => acts.menu(tab)));

  // ── The finger on it ───────────────────────────────────────────────────────────────────────────────────────────
  const onTap = useLatest((on: GridSelection, again: boolean): boolean => {
    if (!sheet) return false;
    const { layout } = sheet;
    const one = isOneCell(layout, on);
    if (!at) {
      if (again && one) begin(on);
      return again && one;
    }
    if (sameChoice(on, cellAt(layout, at.row, at.col))) return true;
    if (cell.current?.takes(boxLabel(on.box, layout))) {
      haptics.selection();
      return true;
    }
    if (!one) {
      leaves(() => {
        haptics.selection();
        onSelect(on);
      });
      return true;
    }
    const to = pinChoice(layout, on);
    if (cell.current?.goes(() => goOn((now) => choiceNow(now, to)))) haptics.selection();
    return true;
  });
  const onSelect = useLatest((on: GridSelection) => {
    alone();
    choose(on);
  });
  const onHold = useLatest((on: GridSelection) =>
    leaves(() => {
      onSelect(on);
      menu(on);
    }),
  );
  const aside = () => {
    if (written) leaves(() => {});
    else if (chosen) choose(null);
  };

  // ── Everyone else ──────────────────────────────────────────────────────────────────────────────────────────────
  const inFront = useIsFocused();
  const writes = at !== null;
  const layout = sheet?.layout;
  const box = chosen?.box;
  useEffect(() => {
    if (!room || !layout || !inFront) return;
    const { key } = layout;
    const told = box && toldBox(layout, box);
    room.setLocal({
      mode: writes ? "editing" : "viewing",
      at: { sheet: key },
      sel: told ? { sheet: { sheet: key, ...told, ...(writes ? { editing: true } : {}) } } : undefined,
    });
  }, [room, layout, box, writes, inFront]);
  const has = (tab: string | undefined): tab is string => tabs.some((one) => one.id === tab);
  const arrived = usePushEnded();
  useRevealHere(id, arrived && sheet !== null, ({ sheet: tab = sheet?.id, range }) => {
    if (!room || !has(tab)) return;
    goTo(tab, () => {
      const cells = range ? parseA1Range(range) : null;
      const there = liveGridLayout(room.doc, tab);
      const on = cells && chosenIn(there, cells);
      if (on) show(on, there);
    });
  });
  const goesTo = ({ sel, at: on }: PeerState) => {
    const tab = sel?.sheet?.sheet ?? on?.sheet;
    if (!room || !has(tab)) return;
    open(tab);
    const theirs = sel?.sheet && heardBox(liveGridLayout(room.doc, tab), sel.sheet);
    if (theirs) bring(theirs);
  };

  // ── The glass ──────────────────────────────────────────────────────────────────────────────────────────────────
  const source = sheet?.source;
  const says = useMemo(
    () => (source && chosen ? chosenWords(t, i18n.language, source, chosen) : null),
    [t, i18n.language, source, chosen],
  );
  const inHand = () => {
    if (!sheet || !source || !chosen || !says) return null;
    const { agent, label } = talk;
    const one = isOneCell(sheet.layout, chosen);
    const called = placeName(t, sheet.layout, chosen);
    return chosenShape(
      <CellsGlass
        name={called}
        words={says}
        ask={
          agent && label
            ? {
                agentId: agent.id,
                label,
                onPress: () => talk.write(aboutCells({ id: sheet.id, name }, sheet.layout, chosen.box)),
              }
            : null
        }
        onWrite={edits && one ? () => begin(chosen) : null}
        onWhole={
          !edits && one && !says.empty
            ? () =>
                trays.open(<CellWords name={called} shown={says.shown} input={source.input(chosen.row, chosen.col)} />)
            : null
        }
        onMore={() => menu(chosen)}
      />,
    );
  };
  const shape =
    written && at && source
      ? writingShape(
          tall,
          <WritingGlass
            ref={cell}
            cell={cellLabel(at.row, at.col)}
            words={written.words}
            number={written.number}
            locale={locale}
            sums={() => toSum(source, at.row, at.col)}
            write={write}
            next={() => goOn((now, from) => beside(now, from, { down: 1 }))}
            onHeight={setTall}
            onClose={() => setHeld(null)}
          />,
        )
      : (talk.shape ?? inHand() ?? talk.rest());

  // ── The page ───────────────────────────────────────────────────────────────────────────────────────────────────
  const preview = detail?.content.kind === "spreadsheet" ? detail.content.preview : undefined;
  // The names have their room from the start.
  const named = room ? tabs.length > 1 : (preview?.sheets ?? 1) > 1;
  const actions = useLiveActions({
    live,
    title,
    detail,
    menu: acts.items.map((item) => ({ ...item, onPress: () => leaves(item.onPress) })),
  });
  return (
    <SheetPaper
      title={title}
      chips={<FileChips live={live} kind="spreadsheet" detail={detail} leaves={leaves} />}
      actions={actions}
      layout={layout}
      named={named}
      names={
        named && sheet ? (
          <GlassTabs
            flat
            label={t("live.sheet.tabs.label")}
            items={tabs.map((tab) => ({ key: tab.id, label: tab.name }))}
            value={sheet.id}
            onChange={goTo}
            hold={edits ? { label: t("common.more"), onHold: onName } : undefined}
          />
        ) : null
      }
      coming={room === null}
      foot={shape.height}
      onAside={aside}
      onMoved={alone}
      grid={(camera, lead) =>
        room && sheet ? (
          <Cells
            room={room}
            camera={camera}
            lead={lead}
            sheet={sheet}
            chosen={chosen}
            reveal={reveal}
            writes={writes}
            edits={edits}
            onSelect={onSelect}
            onTap={onTap}
            onHold={onHold}
            onMoved={alone}
          />
        ) : null
      }
    >
      <Dock shape={shape} />
      <Lead
        live={live}
        fileId={id}
        quiet={written !== null || talk.shape !== null}
        over={chosen ? CHOSEN_H : DOCK.height}
        place={whereOf}
        onGo={goesTo}
      />
    </SheetPaper>
  );
}

/** What tells where someone is from where they were: the sheet they look at, and their cells on it. */
const whereOf = ({ sel, at }: PeerState) =>
  sel?.sheet ? `${sel.sheet.sheet} ${sel.sheet.r1}${sel.sheet.c1} ${sel.sheet.r2}${sel.sheet.c2}` : at?.sheet;

/** The sheet's cells with everyone else on them, of whom it hears by itself: the page isn't drawn again as they move. */
const Cells = memo(function Cells({
  room,
  camera,
  lead,
  sheet: { id, layout, source },
  chosen,
  reveal,
  writes,
  edits,
  onTap,
  ...on
}: {
  room: LiveRoom;
  camera: SheetCamera;
  lead: number;
  sheet: OpenSheet;
  chosen: GridSelection | null;
  reveal: { box: GridBox; n: number } | null;
  writes: boolean;
  edits: boolean;
  onSelect: (on: GridSelection) => void;
  onTap: (on: GridSelection, again: boolean) => boolean;
  onHold: (on: GridSelection) => void;
  onMoved: () => void;
}) {
  const peers = useLivePeers(room);
  const look = usePeerLook();
  const rings = useMemo<GridPeer[]>(
    () =>
      peers.flatMap(({ clientId, self, user, state: { mode, sel } }) => {
        const box = !self && sel?.sheet?.sheet === id && heardBox(layout, sel.sheet);
        return box
          ? {
              key: String(clientId),
              box,
              tint: look(user).tint,
              who: { type: user.kind === "agent" ? "agent" : "person", id: user.id },
              editing: mode === "editing",
            }
          : [];
      }),
    [peers, look, id, layout],
  );
  return (
    <Grid
      {...on}
      {...(edits ? { onTap } : {})}
      camera={camera}
      lead={lead}
      source={source}
      selection={chosen}
      peers={rings}
      reveal={reveal}
      editing={writes}
    />
  );
});
