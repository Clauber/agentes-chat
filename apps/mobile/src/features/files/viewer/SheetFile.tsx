import { type ArtifactDetail, useOfficePreview } from "@agenteschat/client";
import { sheetLocale } from "@agenteschat/live/spreadsheet";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Dock, GlassTabs, IconButton, useToast } from "@/ui";
import { BUTTON_SIZES } from "@/ui/Button";
import { NavBarScrim } from "@/ui/navigation";
import { PageFoot } from "@/ui/PageFoot";
import { ChosenGlass } from "../../live-files/shared/ChosenGlass";
import { pickAct } from "../../live-files/shared/pick-act";
import { chosenShape } from "../../live-files/spreadsheet/CellGlass";
import { CellWords } from "../../live-files/spreadsheet/CellWords";
import { CELL_ICONS, chosenWords, placeName } from "../../live-files/spreadsheet/cell-acts";
import {
  dataGridSource,
  type GridSheetTab,
  sheetText,
  tableWorkbook,
  workbookTabs,
} from "../../live-files/spreadsheet/model";
import { Grid } from "../../live-files/spreadsheet/SheetGrid";
import { SheetPaper } from "../../live-files/spreadsheet/SheetPaper";
import { type GridSelection, isOneCell } from "../../live-files/spreadsheet/selection";
import { LoadFailed } from "../../shared/FirstUse";
import { useColors, useOrgId } from "../../shared/hooks";
import { PaperScreen } from "../../shared/PaperScreen";
import { useCopyText, useLatest } from "../../shared/parts";
import { useSheet } from "../../shared/SheetHost";
import { useEditAs } from "./useEditAs";
import { useFilePage } from "./useFilePage";

const NONE: GridSheetTab[] = [];

/**
 * An Excel, OpenDocument or CSV file as the server read it, or a table of before the spreadsheets (ADR 0198), on the
 * page of a spreadsheet of the workspace, to be read: what one chooses, the glass at its foot says and copies, and with
 * nothing chosen the button that makes an editable copy of it stands there.
 */
export function SheetFile({ detail }: { detail: ArtifactDetail }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const toast = useToast();
  const trays = useSheet();
  const copyText = useCopyText();
  const { content, title } = detail;
  const table = content.kind === "table" ? content : null;
  const preview = useOfficePreview(useOrgId(), table ? null : detail.id, detail.shownVersion);
  const read = preview.data?.kind === "workbook" ? preview.data.workbook : null;
  const workbook = useMemo(
    () => (table ? tableWorkbook(title, table.columns, table.rows) : read),
    [table, title, read],
  );
  const [page] = useFilePage(detail);
  const foot = useEditAs(detail, "workbook");
  const [button, setButton] = useState<number>(BUTTON_SIZES.md.height);

  const locale = useMemo(() => sheetLocale(i18n.language || "en"), [i18n.language]);
  const tabs = useMemo(() => (workbook ? workbookTabs(workbook) : NONE), [workbook]);
  const [tab, open] = useState("0");
  const sheet = workbook?.sheets[Number(tab)];
  const source = useMemo(() => (sheet ? dataGridSource(sheet, locale, tab) : null), [sheet, locale, tab]);
  /** Each sheet keeps what was chosen on it. */
  const [choices, setChoices] = useState<Readonly<Record<string, GridSelection | null>>>({});
  const chosen = choices[tab] ?? null;
  const choose = useLatest((on: GridSelection | null) => setChoices((all) => ({ ...all, [tab]: on })));

  const copy = (on: GridSelection) => {
    const words = sheet && source && sheetText(sheet, source, on.box);
    if (typeof words === "string") copyText(words, t("mobile.live.sheet.copied"));
    else toast({ title: t("mobile.app.failed"), icon: "x" });
  };
  const onHold = useLatest((on: GridSelection) => {
    if (!source) return;
    choose(on);
    void pickAct({
      title: placeName(t, source.layout, on),
      acts: [["copy"]],
      words: { copy: t("mobile.live.sheet.menu.copy") },
      icons: CELL_ICONS,
      agentId: undefined,
    }).then((act) => act && copy(on));
  });
  const inHand = () => {
    if (!source || !chosen) return null;
    const says = chosenWords(t, i18n.language, source, chosen);
    const name = placeName(t, source.layout, chosen);
    const whole = isOneCell(source.layout, chosen) && !says.empty;
    return chosenShape(
      <ChosenGlass
        words={says}
        ask={null}
        onPress={
          whole
            ? () =>
                trays.open(<CellWords name={name} shown={says.shown} input={source.input(chosen.row, chosen.col)} />)
            : null
        }
      >
        <IconButton
          soft
          icon="copy"
          label={t("mobile.live.sheet.menu.copy")}
          disabled={says.empty}
          onPress={() => copy(chosen)}
        />
      </ChosenGlass>,
    );
  };
  const glass = inHand();

  if (!table && (preview.isError || (preview.data && !read?.sheets.length)))
    return (
      <PaperScreen {...page}>
        <LoadFailed
          size="page"
          error={preview.error ?? undefined}
          busy={preview.isFetching}
          onRetry={() => void preview.refetch()}
        />
      </PaperScreen>
    );
  return (
    <SheetPaper
      {...page}
      layout={source?.layout}
      named={tabs.length > 1}
      names={
        tabs.length > 1 ? (
          <GlassTabs
            flat
            label={t("live.sheet.tabs.label")}
            items={tabs.map(({ id, name }) => ({ key: id, label: name }))}
            value={tab}
            onChange={open}
          />
        ) : null
      }
      coming={source === null}
      foot={glass ? glass.height : foot ? button : 0}
      onAside={() => choose(null)}
      grid={(camera, lead) =>
        source ? (
          <Grid camera={camera} lead={lead} source={source} selection={chosen} onSelect={choose} onHold={onHold} />
        ) : null
      }
    >
      {foot ? (
        <PageFoot aside={glass !== null} height={button} onHeight={setButton}>
          {foot}
        </PageFoot>
      ) : glass ? null : (
        <NavBarScrim color={c.bg} />
      )}
      <Dock shape={glass} />
    </SheetPaper>
  );
}
