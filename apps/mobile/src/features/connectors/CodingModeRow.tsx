import { type CustomServer, useCustomServerAction } from "@agenteschat/client";
import { CODING_MODES, type CodingMode, codingModeOf } from "@agenteschat/client/lib/coding-mode";
import { errorText } from "@agenteschat/client/lib/errors";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, GroupedFooter, GroupedList, GroupedRow, Locked, SheetFoot, SheetTitle, Text } from "@/ui";
import { useOrgId } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";

/**
 * Permissão padrão das threads (ADR 0320, 2026-12-26), the web's `CodingModeRow`: on a coding app's connection, how
 * much the app does on its own in the sessions agents start through it. The other modes save at once, Full access
 * only from its own button. Who can't change the connection reads the row.
 */
export function CodingModeRow({ server, editable }: { server: CustomServer; editable: boolean }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const mode = codingModeOf(server);
  if (!mode) return null;
  return (
    <GroupedRow
      label={t("coding.mode.title")}
      value={t(`coding.mode.${mode}.title`)}
      {...(editable && {
        chevron: true,
        onPress: () => sheet.open(<CodingModeSheet server={server} saved={mode} />),
      })}
    />
  );
}

function CodingModeSheet({ server, saved }: { server: CustomServer; saved: CodingMode }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const set = useCustomServerAction(useOrgId()).codingMode;
  const [picked, pick] = useState<CodingMode | null>(null);
  const shown = picked ?? (set.isPending ? set.variables?.mode : undefined) ?? saved;
  const confirming = picked === "full" && saved !== "full";
  const save = (mode: CodingMode) => set.mutate({ id: server.id, mode }, { onSuccess: () => sheet.close() });
  const choose = (mode: CodingMode) => {
    pick(mode === "full" ? mode : null);
    if (mode !== "full") save(mode);
  };
  return (
    <>
      <SheetTitle title={t("coding.mode.title")} />
      <Locked when={set.isPending} style={{ gap: 16 }}>
        <GroupedList>
          {CODING_MODES.map((mode) => (
            <GroupedRow
              key={mode}
              label={t(`coding.mode.${mode}.title`)}
              sub={t(`coding.mode.${mode}.description`)}
              subLines={0}
              checked={shown === mode}
              onPress={() => choose(mode)}
            />
          ))}
        </GroupedList>
        <GroupedFooter>{t("coding.mode.approvals")}</GroupedFooter>
        {confirming ? (
          <Text variant="footnote" tone="danger">
            {t("coding.mode.fullConfirm")}
          </Text>
        ) : null}
        {set.error ? (
          <Text variant="footnote" tone="danger">
            {errorText(t, set.error, i18n.language)}
          </Text>
        ) : null}
      </Locked>
      {confirming ? (
        <SheetFoot>
          <Button
            variant="secondary"
            danger
            wide
            loading={set.isPending}
            label={t("coding.mode.fullAction")}
            onPress={() => save("full")}
          />
        </SheetFoot>
      ) : null}
    </>
  );
}
