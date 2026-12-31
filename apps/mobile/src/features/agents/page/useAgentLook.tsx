import { type Agent, keys, useUpdateAgent } from "@agenteschat/client";
import { patchIn } from "@agenteschat/client/lib/optimistic";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { useErrorToast, useOrgId } from "../../shared/hooks";
import { useSheet } from "../../shared/SheetHost";
import { usePicked } from "../../shared/usePicked";
import { type FullLook, fullLook, sameLook } from "../edit";
import { LookTray } from "../LookTray";

/**
 * Opens an agent's looks in a tray, tried on the agent itself: it wears each one at once wherever it stands in this app.
 * The one it is left with is saved as the tray goes, so its team sees one change and not every try, with Undo.
 * `trying`: that tray is up.
 */
export function useAgentLook(agentId: string) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const qc = useQueryClient();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useErrorToast();
  const update = useUpdateAgent(orgId, agentId);
  const { save } = usePicked<FullLook>();
  const [trying, setTrying] = useState(false);
  const wear = (look: FullLook) =>
    qc.setQueryData<Agent[]>(keys.agents(orgId), patchIn<Agent>(agentId, { appearance: { ...look } }));
  /** `before`: what it goes back to when the server says no. */
  const keep = (look: FullLook, before: FullLook) => {
    wear(look);
    return save(look, () => update.mutateAsync({ appearance: { ...look } })).catch((e) => {
      wear(before);
      failed(e);
      return null;
    });
  };
  const dress = (agent: Agent) => {
    const before = fullLook(agent.appearance);
    let worn = before;
    const onChange = (look: FullLook) => {
      worn = look;
      wear(look);
    };
    const onClose = async () => {
      setTrying(false);
      if (sameLook(worn, before) || !(await keep(worn, before))) return;
      toast({
        title: t("mobile.agent.lookSaved", { name: agent.name }),
        agentId,
        action: { label: t("agentPage.undo"), onPress: () => void keep(before, worn) },
      });
    };
    setTrying(true);
    sheet.open(<LookTray look={before} onChange={onChange} />, { onClose });
  };
  return { dress, trying };
}
