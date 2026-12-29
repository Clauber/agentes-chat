import { ApiError, useApi } from "@agenteschat/client";
import { can, makesAgents } from "@agenteschat/client/lib/permissions";
import { helpUrl } from "@agenteschat/client/lib/server";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { router } from "@/ui/navigation";
import { IMPORT_AGENTS_HREF } from "../agents/import";
import { openPage } from "../ai/parts";
import { useZipDownload } from "../files/actions";
import { exportFileName } from "./logic";
import { ReadOnlyNote, SettingsPage } from "./parts";

/**
 * Importar e exportar (who creates agents; the export, who manages them), as the web's, as far as a phone goes: this
 * workspace as a file, wiki and files included, kept where the person says, with what it never carries and what goes in
 * it. Bringing agents from another app opens Criar agente on that step, never in a workspace being deleted.
 */
export function ImportScreen() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const { orgId, org } = useOrg();
  // Bringing agents in is `create_agents`; the workspace as a file holds every agent, so it is who manages them.
  const allowed = can(org, "create_agents");
  const mayExport = can(org, "manage_agents");
  const { download, busy } = useZipDownload();
  const exported = () =>
    api.imports.exportZip(orgId).catch((error) => {
      // An older server only has the agents' own file.
      if (error instanceof ApiError && error.status === 404)
        return { url: api.imports.exportUrl(orgId), name: exportFileName(new Date()) };
      throw error;
    });

  return (
    <SettingsPage title={t("settings.section.import")}>
      {!allowed ? (
        <ReadOnlyNote />
      ) : (
        <>
          {mayExport ? (
            <>
              {/* What the export holds and what it never does, behind the header's ⓘ, as the web's line under it. */}
              <GroupedHeader
                hint={{
                  name: t("common.about", { label: t("settings.import.exportTitle") }),
                  text: t("settings.import.holdsLine"),
                }}
              >
                {t("settings.import.exportTitle")}
              </GroupedHeader>
              <GroupedList>
                <GroupedRow
                  icon="down"
                  label={busy ? t("mobile.settings.import.preparing") : t("settings.import.download")}
                  disabled={busy}
                  onPress={() => void download(exported)}
                />
                <GroupedRow
                  icon="help"
                  label={t("settings.import.whatsIn")}
                  chevron
                  onPress={() => openPage(helpUrl("import", i18n.language, "export"))}
                />
              </GroupedList>
            </>
          ) : null}
          {makesAgents(org) ? (
            <>
              <GroupedHeader>{t("settings.import.title")}</GroupedHeader>
              <GroupedList>
                <GroupedRow
                  icon="archive"
                  label={t("shell.importAgents")}
                  chevron
                  onPress={() => router.push(IMPORT_AGENTS_HREF as never)}
                />
              </GroupedList>
            </>
          ) : null}
        </>
      )}
    </SettingsPage>
  );
}
