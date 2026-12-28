import { can } from "@agenteschat/client/lib/permissions";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import type { HeaderAction, HeaderMenuItem } from "@/ui";
import { LIVE_ICON, LIVE_KINDS_MADE, LIVE_SF } from "../live-files/routes";
import { useCreateLive } from "../live-files/shared/useCreateLive";
import { chooseAction } from "../settings/parts";
import { tabCreateAction } from "../tabs/logic";
import { useDriveUpload } from "./useDriveUpload";

/**
 * What the Drive's "+" makes where the person is (`folderId`, null: at its top), for who may add files: a document, a
 * spreadsheet, a presentation, a canvas (ADR 0196 §9), a folder, or a file sent from the phone.
 */
export function useDriveCreate({
  folderId,
  newFolder,
  onSaved,
}: {
  folderId: string | null;
  newFolder: (parentId: string | null) => unknown;
  /** Reads the files again once one was sent. */
  onSaved: () => unknown;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const may = can(org, "upload_files");
  const uploader = useDriveUpload(onSaved, folderId);
  const maker = useCreateLive();
  const items: HeaderMenuItem[] = [
    ...LIVE_KINDS_MADE.map((kind) => ({
      icon: LIVE_ICON[kind],
      sf: LIVE_SF[kind],
      label: t(`live.kinds.${kind}`),
      onPress: () => maker.make(kind, { folderId }),
    })),
    { icon: "drive", sf: "folder.badge.plus", label: t("drive.newFolder"), onPress: () => void newFolder(folderId) },
    { icon: "upload", sf: "arrow.up.to.line", label: t("files.upload"), onPress: uploader.pick },
  ];
  const create = may
    ? {
        label: t("live.kinds.newMenu"),
        disabled: uploader.busy || maker.busy !== null,
        onPress: () => chooseAction(t("live.kinds.newMenu"), items, t("mobile.common.cancel")),
        // The bar at the tabs' foot has them in its glass.
        makes: items,
      }
    : null;
  /** The same in a bar of the system's, whose button opens its own menu. */
  const inBar: HeaderAction | null = create && tabCreateAction({ ...create, menu: items });
  return { may, uploader, create, inBar };
}
