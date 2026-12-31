import { keys, useApi, useVault } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { deleteWords, serverKeysOf } from "@agenteschat/client/lib/vault";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { SettingsPage } from "../settings/parts";
import { DeleteByName } from "../shared/DeleteByName";
import { useDirectory, useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { AgentMissing } from "./AgentMissing";

/** Opens "Delete" for an agent. */
export const openAgentDelete = (id: string) => router.push({ pathname: "/agent-delete", params: { id } });

/**
 * Deleting an agent for good (ADR 0082), as the web's Configurações › Zona de perigo. Admins reach it from "Editar
 * agente", and an archived agent's (it has no profile) from Agentes › Arquivados.
 */
export function DeleteAgentScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const orgId = useOrgId();
  const found = useDirectory().anyAgent(id);
  const agent = found?.former === "deleted" ? undefined : found;
  const serverKeys = serverKeysOf(useVault(orgId).data?.items, id);
  const purge = useMutation({ mutationFn: () => api.agents.purge(orgId, id) });

  if (!agent) {
    return (
      <SettingsPage title={t("agentPage.delete.button")}>
        <AgentMissing />
      </SettingsPage>
    );
  }
  const g = agentGrammar(agent.name);
  return (
    <DeleteByName
      title={t("agentPage.delete.title", g)}
      help={t("agentPage.delete.help")}
      // The keys it made for this person's servers go too, and leave a line there only they can remove.
      {...(serverKeys.length > 0 ? { also: deleteWords(t, t("agentPage.delete.serverKeys", g), serverKeys) } : {})}
      typeName={t("agentPage.delete.typeName", g)}
      name={agent.name}
      action={t("agentPage.delete.button")}
      remove={purge}
      onConfirm={() =>
        purge.mutate(undefined, {
          onSuccess: () => {
            successHaptic();
            toast({ title: t("agentPage.delete.done", g), icon: "check" });
            void qc.invalidateQueries({ queryKey: keys.agents(orgId) });
            router.dismissTo("/agents");
          },
        })
      }
    />
  );
}
