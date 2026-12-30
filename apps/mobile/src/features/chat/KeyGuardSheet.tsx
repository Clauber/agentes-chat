import type { FoundKey } from "@agenteschat/client/lib/api-key-text";
import { can } from "@agenteschat/client/lib/permissions";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { Button, CodeWords, GroupedList, GroupedRow, SheetFoot, SheetTitle, Text } from "@/ui";
import { usePlanHold } from "../ai/parts";
import { useOrgId } from "../shared/hooks";
import { type KeyGuardChoice, keyGuardChoices, keyGuardTitle } from "./key-guard";

/**
 * "Isso parece uma chave de API", the web's `KeyGuardDialog` as a sheet: nothing was sent, and nothing goes until the
 * person picks. Its two answers are at its foot, the others one touch further. `skill`: the same question before a
 * skill with a key or a password in it is saved. A name in its prose can be taken for a password, so it says which.
 */
export function KeyGuardSheet({
  found,
  skill = false,
  onPick,
}: {
  found: FoundKey;
  skill?: boolean;
  onPick: (choice: KeyGuardChoice) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const planHeld = usePlanHold(useOrgId(), org) !== null;
  const managesKeys = can(org, "manage_credentials") && !planHeld;
  const [all, setAll] = useState(false);
  return (
    <>
      <SheetTitle title={t(keyGuardTitle(found))} />
      <Text variant="body" tone="ink2">
        {t(skill ? "keyGuard.skillLine" : "keyGuard.line")}
      </Text>
      {skill ? (
        <Text variant="body" tone="ink2">
          <CodeWords text={`\`${found.key}\``} />
        </Text>
      ) : null}
      <GroupedList>
        {all && keyGuardChoices(found, managesKeys).includes("ai") ? (
          <GroupedRow icon="brain" label={t("keyGuard.useAsAi")} onPress={() => onPick("ai")} />
        ) : null}
        {all ? (
          <GroupedRow
            icon={skill ? "check" : "send"}
            label={t(skill ? "keyGuard.saveAnyway" : "keyGuard.send")}
            onPress={() => onPick("send")}
          />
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
