import { useTranslation } from "react-i18next";
import { GroupedList, GroupedRow } from "@/ui";
import { router } from "@/ui/navigation";
import { Note } from "../ai/parts";
import { Gap } from "../settings/parts";

/** Who may not invite: the lock says why, and suggesting someone to those who may is the way on. */
export function NoInvites({ replace = false }: { replace?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <Note icon="lock" inset>
        {t("common.notAllowed")}
      </Note>
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="plus"
          label={t("members.suggest.button")}
          onPress={() => (replace ? router.replace("/suggest-person") : router.push("/suggest-person"))}
        />
      </GroupedList>
    </>
  );
}
