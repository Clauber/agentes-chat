import { useWikiAction, type WikiPageSummary } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import { wikiAudienceOf } from "@agenteschat/client/lib/who-sees";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedList, GroupedRow, useSheetWay } from "@/ui";
import { Gap } from "../settings/parts";
import { WhoSeesTray } from "../shared/WhoSees";
import { WikiAccessTray } from "./WikiAccessTray";

/**
 * Who sees a page (ADR 0151), in a tray: the three choices everything has. Who manages roles goes on from there to the
 * whole of its access: the roles, the agents and who edits it.
 */
export function WikiWhoSees({ page: p }: { page: Pick<WikiPageSummary, "slug" | "audience"> }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const { push } = useSheetWay();
  const action = useWikiAction(orgId);
  const roleIds = p.audience?.roleIds ?? [];
  const byRole = roleIds.length > 0;
  return (
    <WhoSeesTray
      title={t("whoSees.pageTitle")}
      value={p.audience ? { mode: "people", userIds: p.audience.userIds } : { mode: "everyone" }}
      listed={byRole}
      note={(kind) => (byRole && kind === "people" ? t("whoSees.rolesToo") : undefined)}
      more={
        can(org, "manage_roles") ? (
          <>
            <Gap />
            <GroupedList>
              <GroupedRow
                icon="more"
                label={t("whoSees.moreOptions")}
                chevron
                onPress={() => push?.(<WikiAccessTray slug={p.slug} />)}
              />
            </GroupedList>
          </>
        ) : null
      }
      saving={action.isPending}
      save={(choice, kind) =>
        action.mutateAsync({ type: "who", slug: p.slug, audience: wikiAudienceOf(choice, roleIds, kind) })
      }
    />
  );
}
