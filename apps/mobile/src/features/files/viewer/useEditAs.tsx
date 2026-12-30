import { type ArtifactDetail, useOpenAs } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { Button } from "@/ui";
import { useFailed } from "../../routines/hooks";
import { useOrgId } from "../../shared/hooks";
import { openFile } from "../open";

/**
 * The one action of an Office file's page (ADR 0198): an editable copy of it, made beside it and opened, while the file
 * stays as it is. Null for whoever may not add files, and for one that lives outside the Drive.
 */
export function useEditAs(detail: ArtifactDetail, as: "workbook" | "deck" | "document"): ReactNode {
  const { t } = useTranslation();
  const { org } = useOrg();
  const openAs = useOpenAs(useOrgId());
  const failed = useFailed();
  if (!can(org, "upload_files") || detail.inDrive === false) return null;
  return (
    <Button
      variant="primary"
      wide
      label={t(`live.office.editAs.${as}`)}
      hint={t("live.office.editAsHint")}
      loading={openAs.isPending}
      onPress={() =>
        openAs.mutate(detail.id, {
          onSuccess: ({ id, kind, title }) => openFile({ id, kind, title }),
          onError: failed,
        })
      }
    />
  );
}
