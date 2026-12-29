import { INVITE_NOTE_MAX } from "@agenteschat/client/lib/join-requests";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { Button, SheetFoot, SheetTitle, useSheetWay } from "@/ui";
import { TextArea } from "../shared/TextArea";
import { INVITE_NOTE_LIMIT, updateInviteDraft, useInviteDraft } from "./draft";

/** "Recado no e-mail", in a tray. Each letter is the invitation's at once: however the tray goes, nothing is lost. */
export function InviteNote({ draftKey }: { draftKey: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { close } = useSheetWay();
  const note = useInviteDraft(draftKey)?.note ?? "";
  return (
    <>
      <SheetTitle
        title={t("members.dialog.note")}
        subtitle={t("mobile.invitePeople.noteHelp", { max: INVITE_NOTE_MAX })}
      />
      <TextArea
        autoFocus
        value={note}
        onChangeText={(next) => updateInviteDraft(draftKey, (d) => ({ ...d, note: next }))}
        placeholder={t(modeKey(org, "members.dialog.notePlaceholder"), { org: org?.name ?? "" })}
        accessibilityLabel={t("members.dialog.note")}
        limit={INVITE_NOTE_LIMIT}
      />
      <SheetFoot>
        <Button variant="primary" wide label={t("mobile.common.done")} onPress={() => close?.()} />
      </SheetFoot>
    </>
  );
}
