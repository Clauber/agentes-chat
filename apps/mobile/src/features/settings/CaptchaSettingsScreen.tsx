import { useCaptcha, useSaveCaptcha } from "@agenteschat/client";
import { settingsFrozen } from "@agenteschat/client/lib/deletion";
import { can } from "@agenteschat/client/lib/permissions";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedRow } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { useErrorToast } from "../shared/hooks";

/** The phone's one switch for it, a row of Geral's card, with no end-user allowance dashboard. Null until it is read. */
export function useCaptchaRow(): ReactElement | null {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const failed = useErrorToast();
  const settings = useCaptcha(orgId);
  const save = useSaveCaptcha(orgId);
  const editable = can(org, "configure") && !settingsFrozen(org, "general");
  if (!settings.data)
    return settings.isError ? (
      <LoadFailed key="captcha" error={settings.error} onRetry={() => void settings.refetch()} />
    ) : null;
  const enabled =
    save.isPending && save.variables?.enabled !== undefined ? save.variables.enabled : settings.data.policy.enabled;
  return (
    <GroupedRow
      key="captcha"
      label={t("settings.captcha.enabled")}
      hint={{
        name: t("common.about", { label: t("settings.captcha.enabled") }),
        text: t("settings.captcha.disclosureText"),
      }}
      toggle={enabled}
      disabled={!editable || save.isPending}
      onPress={() => save.mutate({ enabled: !enabled }, { onError: failed })}
    />
  );
}
