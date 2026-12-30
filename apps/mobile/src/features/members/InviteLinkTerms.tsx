import { formatShortDate } from "@agenteschat/client/lib/format";
import { INVITE_LINK_MAX_USES, INVITE_LINK_TTL, INVITE_LINK_TTLS } from "@agenteschat/client/lib/invite-start";
import { useTranslation } from "react-i18next";
import { GroupedFooter, GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { pickOne } from "../shared/PickerSheet";
import { type InviteDraft, updateInviteDraft } from "./draft";
import { maxWord, ttlWord } from "./logic";

/** Editar link's own date, a choice beside the ones counted from now. */
const KEEP = "keep";

/**
 * How long a link works and how many people it takes, each picked where it is pressed. On Editar link its own date comes
 * first, and no maximum is below the people it already took.
 */
export function InviteLinkTerms({ draftKey, draft }: { draftKey: string; draft: InviteDraft }) {
  const { t, i18n } = useTranslation();
  const uses = draft.uses ?? 0;
  const own = draft.until ? t("invites.untilDate", { date: formatShortDate(i18n.language, draft.until) }) : null;
  const change = (terms: Pick<InviteDraft, "expiresIn"> | Pick<InviteDraft, "maxUses">) =>
    updateInviteDraft(draftKey, (d) => ({ ...d, ...terms }));
  const pickExpiry = async () => {
    const key = await pickOne({
      title: t("invites.expiresIn"),
      value: draft.expiresIn ?? KEEP,
      options: [
        ...(own ? [{ key: KEEP, label: own }] : []),
        ...INVITE_LINK_TTLS.map((ttl) => ({ key: ttl, label: ttlWord(t, ttl) })),
      ],
    });
    if (key !== null) change({ expiresIn: INVITE_LINK_TTLS.find((ttl) => ttl === key) ?? null });
  };
  const pickMost = async () => {
    const most = INVITE_LINK_MAX_USES.filter((max) => max === null || max >= uses);
    const key = await pickOne({
      title: t("invites.maxUses"),
      value: String(draft.maxUses),
      options: most.map((max) => ({ key: String(max), label: maxWord(t, max) })),
    });
    if (key !== null) change({ maxUses: most.find((max) => String(max) === key) ?? null });
  };
  return (
    <>
      <GroupedHeader>{t("invites.theLink")}</GroupedHeader>
      <GroupedList>
        <GroupedRow
          label={t("invites.expiresIn")}
          value={draft.expiresIn ? ttlWord(t, draft.expiresIn) : (own ?? ttlWord(t, INVITE_LINK_TTL))}
          menu
          onPress={() => void pickExpiry()}
        />
        <GroupedRow
          label={t("invites.maxUses")}
          value={maxWord(t, draft.maxUses)}
          menu
          onPress={() => void pickMost()}
        />
      </GroupedList>
      {uses > 0 ? <GroupedFooter>{t("invites.usedSoFar", { count: uses })}</GroupedFooter> : null}
    </>
  );
}
