import { useMe } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { Button } from "@/ui";
import { router } from "@/ui/navigation";
import { HomeNotice, useNoticeClosed } from "./HomeNotice";

/**
 * On top of Conversas while an email invitation to another workspace waits for this account (`me.invitations`), as
 * the web's line: someone who made a workspace of their own on the way in can still join the one that invited them.
 */
export function useInvitedNotice() {
  const { t } = useTranslation();
  const invitation = useMe().data?.invitations?.[0];
  const notice = useNoticeClosed(`invited.${invitation?.token}`);
  if (!invitation || notice.closed) return null;
  const org = invitation.orgName;
  return (
    <HomeNotice key="invited" icon="mail" waiting title={t("invite.invitedYouNoName", { org })} onClose={notice.close}>
      <Button
        variant="primary"
        size="sm"
        wide
        label={t("invite.enter", { org })}
        onPress={() => router.push({ pathname: "/invite/[token]", params: { token: invitation.token } })}
      />
    </HomeNotice>
  );
}
