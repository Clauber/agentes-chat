import { can } from "@agenteschat/client/lib/permissions";
import { TELEGRAM_APP } from "@agenteschat/client/lib/routine-telegram";
import { surfaceMarkUrl } from "@agenteschat/client/lib/surface-links";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { ConnectorIcon } from "../connectors/ConnectorIcon";
import { openService } from "../connectors/ConnectorsScreen";
import { AgentAccessNote } from "./MailTrigger";

/** Telegram's page in the app store: the team's bot for who manages apps, one's own for anyone else. */
export function useOpenTelegram() {
  const personal = !can(useOrg().org, "manage_connectors");
  return useCallback(() => openService(TELEGRAM_APP, personal), [personal]);
}

/** Leading a list's row. */
export const TelegramMark = () => (
  <ConnectorIcon def={{ iconUrl: surfaceMarkUrl(TELEGRAM_APP), brandColor: null }} label={TELEGRAM_APP} size="row" />
);

/** What a routine that waits on a Telegram message lacks to be saved (`useTelegramLacks`), with the way to it. */
export function TelegramTriggerNote({ lacks, agentId }: { lacks: "bot" | "access"; agentId: string }) {
  const { t } = useTranslation();
  const open = useOpenTelegram();
  if (lacks === "access")
    return (
      <AgentAccessNote agentId={agentId} words="mail.routine.connectorReadsNone" values={{ connector: "Telegram" }} />
    );
  return (
    <View style={styles.note}>
      <Text variant="small" tone="muted">
        {t("routines.form.noTelegram")}
      </Text>
      <Button variant="secondary" size="sm" label={t("mail.routine.openConnectors")} onPress={open} />
    </View>
  );
}

const styles = StyleSheet.create({
  note: { gap: SPACE[2], paddingHorizontal: SPACE[1], paddingTop: SPACE[4], alignItems: "flex-start" },
});
