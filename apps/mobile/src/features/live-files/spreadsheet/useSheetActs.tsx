import { LOCAL } from "@agenteschat/live";
import {
  addSheet,
  cleanSheetName,
  deleteSheet,
  duplicateSheet,
  nextSheetName,
  renameSheet,
  SHEET_NAME_MAX,
  uniqueSheetName,
} from "@agenteschat/live/spreadsheet";
import { useTranslation } from "react-i18next";
import type * as Y from "yjs";
import { confirmAction, type HeaderMenuItem, type IconName, sfSymbolOf } from "@/ui";
import { PromptForm } from "../../shared/PromptForm";
import { useLatest } from "../../shared/parts";
import { useSheet } from "../../shared/SheetHost";
import { pickAct } from "../shared/pick-act";
import type { GridSheetTab } from "./model";
import { useSheetAttempt } from "./useSheetAttempt";
import type { OpenSheet } from "./useSheetCells";

type SheetAct = "rename" | "duplicate" | "delete";
const ICONS = { rename: "pen", duplicate: "duplicate", delete: "trash" } as const satisfies Record<SheetAct, IconName>;

/**
 * What a person does to a spreadsheet's sheets on the phone (ADR 0196): `menu`, at the finger that holds one's name, and
 * `items`, in the bar's "…", for the one in sight and for a new one. `onOpen`: another comes in sight.
 */
export function useSheetActs({
  tabs,
  sheet,
  onOpen,
}: {
  tabs: readonly GridSheetTab[];
  /** The one in sight, null for who only reads the file. */
  sheet: Pick<OpenSheet, "doc" | "id"> | null;
  onOpen: (id: string) => void;
}): { menu: (id: string) => void; items: HeaderMenuItem[] } {
  const { t } = useTranslation();
  const trays = useSheet();
  const attempt = useSheetAttempt();

  const add = (doc: Y.Doc) =>
    attempt(() => onOpen(addSheet(doc, nextSheetName(doc, t("mobile.live.sheet.sheetWord")), LOCAL)));
  const remove = useLatest((doc: Y.Doc, id: string) => {
    const at = tabs.findIndex((tab) => tab.id === id);
    const beside = tabs[at + 1] ?? tabs[at - 1];
    if (attempt(() => deleteSheet(doc, id, LOCAL)) && id === sheet?.id && beside) onOpen(beside.id);
  });
  const run = (act: SheetAct, doc: Y.Doc, { id, name }: GridSheetTab) => {
    switch (act) {
      case "rename":
        trays.open(
          <PromptForm
            title={t("mobile.live.sheet.renameSheet")}
            placeholder={t("live.sheet.tabs.renameLabel")}
            submitLabel={t("common.save")}
            initial={name}
            limit={{ max: SHEET_NAME_MAX }}
            onSubmit={(next) => {
              const went = attempt(() => renameSheet(doc, id, next, LOCAL));
              if (went) trays.close();
              return went;
            }}
          />,
        );
        return;
      case "duplicate":
        attempt(() => {
          const copy = uniqueSheetName(doc, cleanSheetName(t("mobile.live.sheet.copyOf", { name })));
          onOpen(duplicateSheet(doc, id, copy, LOCAL));
        });
        return;
      case "delete":
        confirmAction({
          title: t("mobile.live.sheet.deleteSheetTitle", { name }),
          text: t("mobile.live.sheet.deleteSheetText"),
          action: t("mobile.live.sheet.deleteSheet"),
          onConfirm: () => remove(doc, id),
        });
    }
  };

  const menu = useLatest((id: string) => {
    const tab = tabs.find((one) => one.id === id);
    if (!sheet || !tab) return;
    const { doc } = sheet;
    void pickAct<SheetAct>({
      title: tab.name,
      acts: [["rename", "duplicate"], ["delete"]],
      words: {
        rename: t("live.sheet.tabs.rename"),
        duplicate: t("live.sheet.tabs.duplicate"),
        delete: t("live.sheet.tabs.delete"),
      },
      icons: ICONS,
      agentId: undefined,
    }).then((act) => act && run(act, doc, tab));
  });
  const sight = tabs.find(({ id }) => id === sheet?.id);
  if (!sheet || !sight) return { menu, items: [] };
  const { doc } = sheet;
  const item = (icon: IconName, label: string, onPress: () => void): HeaderMenuItem => ({
    icon,
    sf: sfSymbolOf(icon) ?? "circle",
    label,
    onPress,
  });
  return {
    menu,
    items: [
      item("plus", t("mobile.live.sheet.newSheet"), () => add(doc)),
      item(ICONS.rename, t("mobile.live.sheet.renameSheet"), () => run("rename", doc, sight)),
      item(ICONS.duplicate, t("mobile.live.sheet.duplicateSheet"), () => run("duplicate", doc, sight)),
      // A spreadsheet keeps one at least.
      ...(tabs.length > 1
        ? [
            {
              ...item(ICONS.delete, t("mobile.live.sheet.deleteSheet"), () => run("delete", doc, sight)),
              destructive: true,
            },
          ]
        : []),
    ],
  };
}
