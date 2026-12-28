import {
  useForgetRightHandLearned,
  useSetTeamWeekPrefs,
  useSettings,
  useTeamWeekPrefs,
  useUpdateSettings,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { can } from "@agenteschat/client/lib/permissions";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { confirmAction, GroupedList, GroupedRow, SHEET_X, SheetTitle, SkeletonList, useToast } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";

/**
 * How the right hand learns, in a tray over what it keeps (the web's Memory tab card): the person's own switch, Forget
 * all (only what is theirs), and for who configures the workspace, the workspace's switch.
 */
export function HowItLearns({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const toast = useToast();
  const prefsQ = useTeamWeekPrefs(orgId);
  const prefs = prefsQ.data;
  const setPrefs = useSetTeamWeekPrefs(orgId);
  const settingsQ = useSettings(orgId);
  const settings = settingsQ.data;
  const setSettings = useUpdateSettings(orgId);
  const forget = useForgetRightHandLearned(orgId, agentId);
  const failed = (e: unknown) => toast({ title: errorText(t, e), icon: "x" });
  const workspaceOn = settings?.rightHandLearns !== false;
  const fromYou = t("agentPage.memory.learning.fromYou");
  const workspace = t("agentPage.memory.learning.workspace");
  const forgetAll = t("agentPage.memory.learning.forgetAll");
  const lost = [prefsQ, settingsQ].filter((q) => q.isError && !q.data);
  return (
    <>
      <SheetTitle title={t("agentPage.memory.learning.title")} />
      {lost.length === 0 && (!prefs || !settings) ? (
        <View style={styles.bleed}>
          <SkeletonList rows={2} />
        </View>
      ) : (
        <GroupedList>
          {prefs && settings ? (
            <GroupedRow
              label={fromYou}
              hint={{ name: t("common.about", { label: fromYou }), text: t("agentPage.memory.learning.fromYouHint") }}
              {...(!workspaceOn ? { status: t("agentPage.memory.learning.workspaceOff") } : {})}
              toggle={workspaceOn && !prefs.learnOff}
              disabled={!workspaceOn}
              onPress={() => setPrefs.mutate({ learnOff: !prefs.learnOff }, { onError: failed })}
            />
          ) : null}
          {settings && can(org, "configure") ? (
            <GroupedRow
              label={workspace}
              hint={{
                name: t("common.about", { label: workspace }),
                text: t("agentPage.memory.learning.workspaceHint"),
              }}
              toggle={workspaceOn}
              disabled={setSettings.isPending}
              onPress={() => setSettings.mutate({ rightHandLearns: !workspaceOn }, { onError: failed })}
            />
          ) : null}
          <GroupedRow
            label={forgetAll}
            danger
            hint={{ name: t("common.about", { label: forgetAll }), text: t("agentPage.memory.learning.forgetAllHint") }}
            disabled={forget.isPending}
            onPress={() =>
              confirmAction({
                title: t("agentPage.memory.learning.forgetTitle"),
                text: t("agentPage.memory.learning.forgetText"),
                action: forgetAll,
                onConfirm: () =>
                  forget.mutate(undefined, {
                    onSuccess: () => toast({ title: t("agentPage.memory.learning.forgotten"), icon: "check" }),
                    onError: failed,
                  }),
              })
            }
          />
        </GroupedList>
      )}
      {lost.length > 0 ? (
        <LoadFailed
          error={lost[0]?.error}
          onRetry={() => {
            for (const q of lost) void q.refetch();
          }}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ bleed: { marginHorizontal: -SHEET_X } });
