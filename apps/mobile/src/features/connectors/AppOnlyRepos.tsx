import { useCatalog, useConnections } from "@agenteschat/client";
import { githubAppAlone } from "@agenteschat/client/lib/connected";
import { can } from "@agenteschat/client/lib/permissions";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { Button, GroupedFooter, UnderGroup } from "@/ui";
import { useConnectNow } from "./connect";

/**
 * Under a list of repositories, why one the person only collaborates on is missing, as on the web: GitHub is connected
 * through the agentes.chat app alone. Who manages apps connects an account from here and is back on the same page,
 * anyone else reads whom to ask. Nothing while an account is connected.
 */
export function AppOnlyRepos() {
  const { t } = useTranslation();
  const { org, orgId } = useOrg();
  const connections = useConnections(orgId);
  const def = useCatalog().data?.connectors.find((c) => c.id === "github");
  const connect = useConnectNow();
  if (!githubAppAlone(connections.data)) return null;
  const connects = can(org, "manage_connectors");
  return (
    <>
      <GroupedFooter>{t(connects ? "repos.appOnly" : "repos.appOnlyAsk")}</GroupedFooter>
      {def && connects ? (
        <UnderGroup>
          <Button
            variant="text"
            size="sm"
            label={t("githubApp.connectAccount")}
            loading={connect.busy}
            onPress={() => void connect.run({ def, account: true })}
          />
        </UnderGroup>
      ) : null}
    </>
  );
}
