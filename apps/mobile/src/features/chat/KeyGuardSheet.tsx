import type { FoundKey } from "@agenteschat/client/lib/api-key-text";
import { can } from "@agenteschat/client/lib/permissions";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { Button, GroupedList, GroupedRow, SheetFoot, SheetTitle, Text } from "@/ui";
import { usePlanHold } from "../ai/parts";
import { useOrgId } from "../shared/hooks";
import { type KeyGuardChoice, keyGuardChoices, keyGuardTitle } from "./key-guard";

/**
 * "Isso parece uma chave de API", the web's `KeyGuardDialog` as a sheet: nothing was sent, and nothing goes until the
 * person picks. Its two answers are at its foot, the others one touch further.
 */
export function KeyGuardSheet({ found, onPick }: { found: FoundKey; onPick: (choice: KeyGuardChoice) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const planHeld = usePlanHold(useOrgId(), org) !== null;
  const managesKeys = can(org, "manage_credentials") && !planHeld;
  const [all, setAll] = useState(false);
  return (
    <>
      <SheetTitle title={t(keyGuardTitle(found))} />
      <Text variant="body" tone="ink2">
        {t("keyGuard.line")}
      </Text>
      <GroupedList>
        {all && keyGuardChoices(found, managesKeys).includes("ai") ? (
          <GroupedRow icon="brain" label={t("keyGuard.useAsAi")} onPress={() => onPick("ai")} />
        ) : null}
        {all ? (
          <GroupedRow icon="send" label={t("keyGuard.send")} onPress={() => onPick("send")} />
        ) : (
          <GroupedRow icon="more" label={t("common.more")} onPress={() => setAll(true)} />
        )}
      </GroupedList>
      <SheetFoot>
        <Button variant="primary" wide label={t("keyGuard.vault")} onPress={() => onPick("vault")} />
        <Button variant="secondary" wide label={t("keyGuard.remove")} onPress={() => onPick("remove")} />
      </SheetFoot>
    </>
  );
}
