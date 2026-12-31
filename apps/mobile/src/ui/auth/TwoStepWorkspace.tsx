import { otherWorkspaces } from "@agenteschat/client/lib/deletion";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { signOut } from "@/features/account";
import type { OrgState } from "@/providers/org";
import { router } from "@/ui/navigation";
import { Button } from "../Button";
import { useTheme } from "../theme";
import { AuthScaffold } from "./AuthScaffold";

/**
 * The chosen workspace's owner asks everybody for two-step sign-in and this person has none (ADR 0352), as the web's
 * `TwoStepScreen`: set it up, another of their workspaces, or Sair. It covers the app; its page opens over it.
 */
export function TwoStepWorkspace({ state }: { state: OrgState }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  // Until the session gate takes this screen away: signing out can wait on a server that doesn't answer.
  const [leaving, setLeaving] = useState(false);
  const org = state.orgs.find((o) => o.id === state.orgId);
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]} accessibilityViewIsModal>
      <AuthScaffold title={t("twoStep.required.title", { org: org?.name ?? "" })} subtitle={t("twoStep.required.lead")}>
        <Button
          variant="primary"
          wide
          label={t("twoStep.required.setUp")}
          disabled={leaving}
          onPress={() => router.push("/me/two-step")}
        />
        {otherWorkspaces(state.orgs, state.orgId).map((o) => (
          <Button
            key={o.id}
            variant="secondary"
            wide
            label={o.name}
            disabled={leaving}
            onPress={() => state.setOrgId(o.id)}
          />
        ))}
        <Button
          variant="ghost"
          wide
          label={t("mobile.org.signOut")}
          loading={leaving}
          disabled={leaving}
          onPress={() => {
            setLeaving(true);
            void signOut().finally(() => setLeaving(false));
          }}
        />
      </AuthScaffold>
    </View>
  );
}
