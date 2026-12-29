import { useCreateDashboard } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { useFailed } from "../routines/hooks";
import { useOrgId } from "../shared/hooks";
import { PromptForm } from "../shared/PromptForm";
import { successHaptic } from "../shared/parts";
import { BOARD_NAME } from "./logic";

/** A new board: its name, and it is there, seen by nobody else until it is shared. `onMade`: with its id. */
export function NewBoardTray({ onMade }: { onMade: (id: string) => void }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const failed = useFailed();
  const create = useCreateDashboard(orgId);
  return (
    <PromptForm
      title={t("dashboards.create.title")}
      intro={t("dashboards.audience.privateHint")}
      placeholder={t("dashboards.create.namePlaceholder")}
      submitLabel={t("mobile.dashboards.create")}
      keep={`new-board:${orgId}`}
      limit={BOARD_NAME}
      onSubmit={(title) =>
        create
          .mutateAsync({ title, audience: "private", roleIds: [], editPolicy: "owner", editRoleIds: [] })
          .then((board) => {
            successHaptic();
            onMade(board.id);
          })
          .catch((error) => {
            failed(error);
            return false;
          })
      }
    />
  );
}
