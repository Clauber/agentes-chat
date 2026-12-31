import { useRightHandServers, useSetRightHandServer } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { AGENT_PAGE } from "@agenteschat/i18n/agent-page";
import { useTranslation } from "react-i18next";
import { EmptyState, GroupedHeader, GroupedList, GroupedRow, SkeletonList, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { errorHaptic } from "../shared/parts";

/** The web's "Tool servers on <computer>" row in "Just for you"; nothing where the right hand can have none. */
export function RightHandServersRow({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const value = useRightHandServers(useOrgId()).data;
  if (!AGENT_PAGE.rightHandServers.shows({ rightHandServers: Boolean(value) }) || !value) return null;
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="plug"
          label={t("agentPage.toolServers.title", { machine: value.computer })}
          value={t("agentPage.overview.builtinCount", {
            count: value.servers.filter((s) => s.on).length,
            total: value.servers.length,
          })}
          chevron
          onPress={() => router.push({ pathname: "/agent-tools/[id]", params: { id: agentId } })}
        />
      </GroupedList>
    </>
  );
}

/** Each server the person's own right hand may use: the agent it comes from, a switch of theirs alone, why it waits. */
export function RightHandServersScreen({ name }: { name: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const orgId = useOrgId();
  const query = useRightHandServers(orgId);
  const set = useSetRightHandServer(orgId);
  const value = query.data;
  if (!value) {
    return (
      <SettingsPage title={t("agentPage.toolServers.add")}>
        {query.isLoading ? (
          <SkeletonList rows={3} />
        ) : query.isError ? (
          <LoadFailed error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <EmptyState icon="plug" title={t("common.gone")} />
        )}
      </SettingsPage>
    );
  }
  const title = t("agentPage.toolServers.title", { machine: value.computer });
  return (
    <SettingsPage title={title}>
      <Gap />
      <GroupedHeader
        hint={{ name: t("common.about", { label: title }), text: t("rightHand.servers.hint", agentGrammar(name)) }}
      >
        {value.computer}
      </GroupedHeader>
      <GroupedList>
        {value.servers.map((s) => (
          <GroupedRow
            key={s.name}
            icon="plug"
            label={s.name}
            sub={s.from ? t("rightHand.servers.from", { agent: s.from }) : t("rightHand.servers.own")}
            {...(s.waits ? { belowText: t(`rightHand.servers.waits.${s.waits}`), subLines: 0 } : {})}
            toggle={s.on}
            disabled={set.isPending}
            onPress={() =>
              set.mutate(
                { server: s.name, on: !s.on },
                {
                  onError: (err) => {
                    errorHaptic();
                    toast({ title: errorText(t, err), icon: "x" });
                  },
                },
              )
            }
          />
        ))}
      </GroupedList>
    </SettingsPage>
  );
}
