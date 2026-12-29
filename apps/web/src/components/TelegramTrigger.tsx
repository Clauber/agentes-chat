import { TELEGRAM_APP } from "@agenteschat/client/lib/routine-telegram";
import { useTranslation } from "react-i18next";
import { AppStoreLink } from "@/components/app-store-context";
import { AgentAccessNote } from "@/components/EmailTrigger";
import { SurfaceMark } from "@/components/SurfaceLink";

export function TelegramTriggerNote({ lacks, agentId }: { lacks: "bot" | "access"; agentId: string }) {
  const { t } = useTranslation();
  if (lacks === "access")
    return (
      <AgentAccessNote agentId={agentId} words="mail.routine.connectorReadsNone" values={{ connector: "Telegram" }} />
    );
  return (
    <p className="newag__note ac-iconline">
      <SurfaceMark id={TELEGRAM_APP} />
      <span>
        {t("routines.form.noTelegram")}{" "}
        <AppStoreLink className="ac-link" app={TELEGRAM_APP}>
          {t("mail.routine.openConnectors")}
        </AppStoreLink>
      </span>
    </p>
  );
}
