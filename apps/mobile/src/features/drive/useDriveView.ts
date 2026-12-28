import { DRIVE_SORTS, type DriveSort, type DriveView, isDriveView } from "@agenteschat/client/lib/drive";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { readValueSync, STORED, writeValue } from "@/lib/storage";
import type { HeaderMenuItem } from "@/ui";

/** How each order and each look is drawn in the menu. */
const ORDER_MARK = {
  recent: { icon: "clock", sf: "clock" },
  name: { icon: "textTool", sf: "textformat" },
  kind: { icon: "doc", sf: "doc.text" },
} as const satisfies Record<DriveSort, Pick<HeaderMenuItem, "icon" | "sf">>;
const LOOK_MARK = {
  list: { icon: "list", sf: "list.bullet" },
  grid: { icon: "grid", sf: "square.grid.2x2" },
} as const satisfies Record<DriveView, Pick<HeaderMenuItem, "icon" | "sf">>;
const LOOK_WORD = { list: "drive.viewList", grid: "drive.viewGrid" } as const satisfies Record<DriveView, string>;

const keptOrder = () => DRIVE_SORTS.find((order) => order === readValueSync(STORED.driveOrder)) ?? "recent";
const keptLook = (): DriveView => {
  const kept = readValueSync(STORED.driveLook);
  return isDriveView(kept) ? kept : "list";
};

/**
 * How the person likes the Drive's files, on this phone: the order they come in and whether as rows or as cards, at its
 * top and in every folder. And the menu's lines that change them.
 */
export function useDriveView() {
  const { t } = useTranslation();
  const [order, setOrder] = useState<DriveSort>(keptOrder);
  const [look, setLook] = useState<DriveView>(keptLook);
  const chooseOrder = useCallback((next: DriveSort) => {
    setOrder(next);
    void writeValue(STORED.driveOrder, next);
  }, []);
  const chooseLook = useCallback((next: DriveView) => {
    setLook(next);
    void writeValue(STORED.driveLook, next);
  }, []);
  const items = useMemo<HeaderMenuItem[]>(
    () => [
      ...DRIVE_SORTS.map((key) => ({
        ...ORDER_MARK[key],
        label: t(`drive.sort.${key}`),
        section: "order",
        checked: key === order,
        onPress: () => chooseOrder(key),
      })),
      ...(["list", "grid"] as const).map((key) => ({
        ...LOOK_MARK[key],
        label: t(LOOK_WORD[key]),
        section: "look",
        checked: key === look,
        onPress: () => chooseLook(key),
      })),
    ],
    [t, order, look, chooseOrder, chooseLook],
  );
  return { order, look, items };
}
