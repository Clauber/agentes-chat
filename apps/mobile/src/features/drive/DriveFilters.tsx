import type { ArtifactKind } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import type { IconName, RowMenuItem } from "@/ui";
import { PlaceFilters } from "../shared/PlaceFilters";
import { DRIVE_TYPES, type DriveType, TYPES_IN_ROW, typesInMenu } from "./logic";

/** The mark of each type that has its word only in the menu. */
const TYPE_ICON: Partial<Record<DriveType, IconName>> = {
  presentations: "slides",
  canvases: "canvas",
  tables: "spreadsheet",
  diffs: "code",
};

/**
 * The words over the Drive's files: everything, or one type of them, looked for in the whole Drive. At the row's end
 * the menu of the list: the types it holds that have no word of their own, whose word stands in the row while it is the
 * one in effect, then the order the files come in and how they are drawn (`view`).
 */
export function DriveFilters({
  value,
  onChange,
  counts,
  view,
}: {
  value: DriveType;
  onChange: (next: DriveType) => void;
  /** How many of each kind the whole Drive holds; null: not known. */
  counts: Partial<Record<ArtifactKind, number>> | null;
  view: readonly RowMenuItem[];
}) {
  const { t } = useTranslation();
  const word = (type: DriveType) => ({ key: type, label: t(`mobile.drive.type.${type}`) });
  return (
    <PlaceFilters
      label={t("drive.filters")}
      items={DRIVE_TYPES.filter((type) => TYPES_IN_ROW.has(type)).map(word)}
      asked={TYPES_IN_ROW.has(value) ? null : word(value)}
      value={value}
      onChange={onChange}
      menu={{
        icon: "filter",
        label: t("drive.display"),
        items: [
          ...typesInMenu(counts, value).map((type) => ({
            icon: TYPE_ICON[type] ?? "file",
            label: word(type).label,
            section: "type",
            checked: type === value,
            // The one in effect, pressed again, gives everything back.
            onPress: () => onChange(type === value ? "all" : type),
          })),
          ...view,
        ],
      }}
    />
  );
}
