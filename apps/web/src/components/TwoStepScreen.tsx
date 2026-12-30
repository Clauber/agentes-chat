import type { Me, OrgSummary } from "@agenteschat/client";
import { Button } from "@agenteschat/ui";
import { Suspense } from "react";
import { useTranslation } from "react-i18next";
import { ClosedScreen, OtherWorkspaces, SignOutButton } from "@/components/Standing";
import { useSignOut } from "@/hooks/useSignOut";
import { lazyDialog } from "@/lib/lazy-dialog";
import { useOpenParam } from "@/lib/open-param";

const TwoStepDialog = lazyDialog(() => import("./TwoStep").then((m) => m.TwoStepDialog));

/**
 * The workspace's owner asks everybody for two-step sign-in and this person has none (ADR 0352): set up here, then the
 * workspace. Their other workspaces and Sair stay a click away. A file of its own: `Standing.tsx` is in the first load.
 */
export function TwoStepScreen({ org, me }: { org: OrgSummary; me: Me }) {
  const { t } = useTranslation();
  const leave = useSignOut();
  // In the address, so a sign-in again (setting it up may ask for one) comes back to it.
  const [account, setAccount] = useOpenParam("account");
  return (
    <ClosedScreen
      title={t("twoStep.required.title", { org: org.name })}
      lead={t("twoStep.required.lead")}
      hint={t("twoStep.about")}
    >
      <Button variant="primary" size="lg" block onClick={() => setAccount("two-step")}>
        {t("twoStep.required.setUp")}
      </Button>
      <OtherWorkspaces org={org} me={me} disabled={leave.pending} quiet />
      <SignOutButton leave={leave} />
      <Suspense fallback={null}>
        <TwoStepDialog open={account === "two-step"} onClose={() => setAccount(null)} />
      </Suspense>
    </ClosedScreen>
  );
}
