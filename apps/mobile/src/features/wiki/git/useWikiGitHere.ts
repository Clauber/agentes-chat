import { can } from "@agenteschat/client/lib/permissions";
import { useWikiGitSyncs } from "@agenteschat/client/lib/wiki-git-sync";
import { useOrg } from "@/providers/org";

/** The wiki's folders that have a repository, for whoever takes care of them: writing the wiki isn't enough. */
export function useWikiGitHere() {
  const { orgId, org } = useOrg();
  const manages = can(org, "edit_wiki") && can(org, "manage_connectors");
  return { manages, syncs: useWikiGitSyncs(orgId, manages) };
}
