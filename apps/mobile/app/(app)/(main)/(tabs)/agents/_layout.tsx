import { useTranslation } from "react-i18next";
import { TabStack } from "@/ui/navigation";
import { Paper } from "@/ui/theme";

/** Agentes: a stack whose root has the native large title. */
export default function AgentsStack() {
  const { t } = useTranslation();
  return (
    <Paper>
      <TabStack title={t("mobile.agents.title")} />
    </Paper>
  );
}
