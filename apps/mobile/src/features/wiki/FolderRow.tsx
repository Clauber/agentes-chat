import { useWikiTree } from "@agenteschat/client";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { GroupedRow, useSheetWay } from "@/ui";
import { useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { PromptForm } from "../shared/PromptForm";
import { cleanFolder, folderOutline, pathSaid } from "./logic";

/** As many letters as a folder's path takes (the server's own limit). */
const PATH_MAX = 200;
/** What isn't a folder among the picks: a path never begins with a slash. */
const TOP = "/top";
const NEW = "/new";

/**
 * The folder a page is in or will be, as a row of a tray: a press lists the ones there are, as a tree, and makes a new
 * one by its name on the tray's next page.
 */
export function FolderRow({ folder, onPick }: { folder: string; onPick: (folder: string) => void }) {
  const { t } = useTranslation();
  const { push } = useSheetWay();
  const pages = useWikiTree(useOrgId()).data;
  const folders = useMemo(() => folderOutline(pages ?? []), [pages]);
  const pick = async () => {
    const key = await pickOne({
      title: t("wiki.props.folderHint"),
      value: folder || TOP,
      acts: true,
      options: [
        { key: TOP, label: t("wiki.props.noFolder"), leading: { kind: "icon", name: "doc" } },
        ...folders.map(({ path, name, depth }) => ({
          key: path,
          label: name,
          depth,
          keywords: path,
          leading: { kind: "icon" as const, name: "drive" as const },
        })),
        { key: NEW, label: t("drive.newFolder"), section: "", leading: { kind: "icon", name: "plus" } },
      ],
    });
    if (key === NEW) push?.(<NewFolder onName={onPick} />);
    else if (key !== null) onPick(key === TOP ? "" : key);
  };
  return (
    <GroupedRow
      icon="drive"
      label={t("wiki.props.folderHint")}
      value={folder ? pathSaid(folder) : t("wiki.props.noFolder")}
      menu
      onPress={() => void pick()}
    />
  );
}

/** A folder there isn't yet: it is made as the page goes into it. A slash in the name makes one inside another. */
function NewFolder({ onName }: { onName: (folder: string) => void }) {
  const { t } = useTranslation();
  const { back } = useSheetWay();
  return (
    <PromptForm
      title={t("drive.newFolder")}
      placeholder={t("wiki.form.folderPlaceholder")}
      submitLabel={t("drive.create")}
      limit={{ max: PATH_MAX }}
      onSubmit={(name) => {
        const path = cleanFolder(name);
        if (!path) return false;
        onName(path);
        back?.();
      }}
    />
  );
}
