import {
  type AgentProxyTest,
  proxyOf,
  proxyTestLine,
  useAgentProxies,
  useAgentProxyMutations,
  useMachines,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { upperFirst } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import {
  CODE_INPUT,
  confirmAction,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  GroupedTextField,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { Gap, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";

/** The proxy's screen: one computer's (`machineId`) or, with none, the workspace's. */
export const openProxy = (machineId: string | null) =>
  router.push({ pathname: "/settings/computers/proxy", params: machineId ? { machineId } : {} });

/**
 * The proxy row's value, on a computer's page and on Devices: this computer's own proxy is on, the workspace's
 * serves it, or none (undefined while the proxies load).
 */
export function useProxyWord(machineId: string | null): string | undefined {
  const { t } = useTranslation();
  const proxies = useAgentProxies(useOrgId());
  if (!proxies.data) return undefined;
  const now = proxyOf(proxies.data, machineId);
  return !now
    ? t("mobile.settings.machine.proxyNone")
    : now.from === "workspace" && machineId !== null
      ? t("mobile.settings.machine.proxyWorkspace")
      : t("mobile.settings.machine.proxyOn");
}

/**
 * The web's "Proxy para os agentes" (ADR 0262) as a screen of its own, pushed from a computer's page or, for the
 * workspace's (`machineId` null), from Devices: what agents go out through now (the order they go out in behind
 * the ⓘ), how the last test went, and for who may set it the address (typed once; only its host and port come back),
 * Save in the bar (which tests it too), Test and Remove proxy.
 */
export function ProxyScreen({ machineId }: { machineId: string | null }) {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const toast = useToast();
  const proxies = useAgentProxies(orgId);
  const machines = useMachines(orgId);
  const act = useAgentProxyMutations(orgId);
  const [url, setUrl] = useState("");
  const [test, setTest] = useState<AgentProxyTest | null>(null);
  // A computer's own: admins, and whoever connected it.
  const manages = machineId !== null && machines.data?.find((m) => m.id === machineId)?.canManage === true;
  const may = can(org, "configure") || manages;
  const now = proxyOf(proxies.data, machineId);
  const own = machineId === null ? proxies.data?.workspace : proxies.data?.computers[machineId];
  const busy = act.set.isPending || act.remove.isPending || act.test.isPending;
  const typed = url.trim();
  // Back with an address typed and not saved asks first.
  useUnsavedGuard(typed.length > 0);
  const fail = (e: unknown) => toast({ title: errorText(t, e), icon: "x" });
  const runTest = () => {
    setTest(null);
    act.test.mutate({ machineId, ...(typed ? { url: typed } : {}) }, { onSuccess: setTest, onError: fail });
  };
  const save = () => {
    if (busy || !typed) return;
    act.set.mutate(
      { machineId, url: typed },
      {
        onSuccess: () => {
          setUrl("");
          runTest();
        },
        onError: fail,
      },
    );
  };
  // Under what it is now: whose it is (the workspace's, on a computer's screen) and whether it signs in.
  const nowLine = now
    ? upperFirst(
        [
          now.from === "workspace" && machineId !== null ? t("mobile.settings.machine.proxyWorkspace") : null,
          now.view.hasAuth ? t("agentProxy.withSignIn") : null,
        ]
          .filter(Boolean)
          .join(" · "),
      )
    : "";
  const order = { name: t("common.about", { label: t("agentProxy.title") }), text: t("agentProxy.order") };
  if (!proxies.data)
    return (
      <SettingsPage title={t("agentProxy.title")}>
        {proxies.isError ? (
          <LoadFailed error={proxies.error} onRetry={() => void proxies.refetch()} />
        ) : (
          <SkeletonList rows={2} />
        )}
      </SettingsPage>
    );
  // With no proxy and nothing tested, the empty field says it: no "Now" group over it to say "No proxy" again.
  const showNow = Boolean(now || test || !may);
  return (
    <SettingsPage
      title={t("agentProxy.title")}
      {...(may ? { action: { label: t("agentProxy.save"), disabled: busy || !typed, onPress: save } } : {})}
      busy={act.set.isPending}
    >
      {showNow ? (
        <>
          <GroupedHeader hint={order}>{t("mobile.settings.machine.proxyNow")}</GroupedHeader>
          <GroupedList>
            <GroupedRow
              icon="wifi"
              label={now ? now.view.label : t("mobile.settings.machine.proxyNoneLabel")}
              {...(nowLine ? { sub: nowLine } : {})}
            />
            {test ? (
              <GroupedRow
                icon={test.ok ? "check" : "x"}
                label={t(test.ok ? "mobile.settings.machine.proxyWorks" : "mobile.settings.machine.proxyFailed")}
              />
            ) : null}
          </GroupedList>
          {/* The test's own words: where agents come out, or why it failed. */}
          {test ? <GroupedFooter>{proxyTestLine(t, test, i18n.language)}</GroupedFooter> : null}
        </>
      ) : null}
      {may ? (
        <>
          <GroupedHeader {...(showNow ? {} : { hint: order })}>
            {t(own ? "agentProxy.replace" : "agentProxy.address")}
          </GroupedHeader>
          <GroupedList>
            <GroupedTextField
              headed
              value={url}
              onChangeText={setUrl}
              {...CODE_INPUT}
              keyboardType="url"
              returnKeyType="done"
              onSubmitEditing={save}
              editable={!busy}
              placeholder={t("agentProxy.example")}
              label={t(own ? "agentProxy.replace" : "agentProxy.address")}
            />
          </GroupedList>
          <Gap />
          <GroupedList>
            <GroupedRow
              label={act.test.isPending ? t("mobile.settings.machine.proxyTesting") : t("agentProxy.test")}
              disabled={busy || (!typed && !own)}
              onPress={runTest}
            />
            {own && !typed ? (
              <GroupedRow
                label={t("mobile.settings.machine.proxyRemove")}
                danger
                disabled={busy}
                onPress={() =>
                  confirmAction({
                    title: t("agentProxy.removeAsk.title"),
                    text: t("agentProxy.removeAsk.text"),
                    action: t("agentProxy.remove"),
                    onConfirm: () => {
                      setTest(null);
                      act.remove.mutate(machineId, { onError: fail });
                    },
                  })
                }
              />
            ) : null}
          </GroupedList>
        </>
      ) : null}
      {/* Whose computer it is says whether they may set its proxy. */}
      {machineId !== null && !may && machines.isError && !machines.data ? (
        <LoadFailed error={machines.error} onRetry={() => void machines.refetch()} />
      ) : null}
    </SettingsPage>
  );
}
