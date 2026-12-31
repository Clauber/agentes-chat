import { useKeepTwoStep, useMe } from "@agenteschat/client";
import { twoStepDay } from "@agenteschat/client/lib/two-step";
import { useTranslation } from "react-i18next";
import { Button, useToast } from "@/ui";
import { HomeNotice, useNoticeClosed } from "./HomeNotice";

/**
 * On top of Conversas while two-step sign-in is about to go off by itself (ADR 0352), as the web's line: somebody
 * signing in said the app and the codes are lost, and the email about it reached that same mailbox.
 */
export function useTwoStepNotice() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const offAt = useMe().data?.user.twoStepOffAt;
  const keep = useKeepTwoStep();
  const notice = useNoticeClosed(`two-step.${offAt}`);
  if (!offAt || notice.closed) return null;
  return (
    <HomeNotice
      key="two-step"
      icon="lock"
      waiting
      title={t("twoStep.title")}
      sub={t("twoStep.ending", { day: twoStepDay(i18n.language, offAt) })}
      onClose={notice.close}
    >
      <Button
        variant="primary"
        size="sm"
        wide
        label={t("twoStep.keep")}
        loading={keep.isPending}
        disabled={keep.isPending}
        onPress={() => keep.mutate(undefined, { onSuccess: () => toast({ title: t("twoStep.kept"), icon: "check" }) })}
      />
    </HomeNotice>
  );
}
