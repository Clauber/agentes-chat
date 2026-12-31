import { type Adapters, createDomainDns } from "@agenteschat/adapters";
import { agentMailOf, type Config } from "@agenteschat/config";
import { isBlockedAddress, setAgentMailServer } from "@agenteschat/engine";

/**
 * Agents' own email as this server's settings have it (`AGENT_MAIL_*`, ADR 0333). In them a list of workspaces that is
 * null means every one, so none of them falls back to an empty list, which means nobody.
 */
export function startAgentMail(config: Config, adapters: Pick<Adapters, "agentMail" | "platformBlobs">): void {
  const settings = agentMailOf(config);
  if (!settings || !adapters.agentMail) {
    setAgentMailServer(null);
    return;
  }
  const ownDomains = {
    orgs: settings.ownDomainOrgs,
    appHost: new URL(config.PUBLIC_URL).hostname,
    dns: createDomainDns(isBlockedAddress),
  };
  setAgentMailServer(adapters.agentMail, settings.onlyOrgs, ownDomains, settings.newAddresses, {
    orgs: settings.signatureOrgs,
    blobs: adapters.platformBlobs,
  });
}
