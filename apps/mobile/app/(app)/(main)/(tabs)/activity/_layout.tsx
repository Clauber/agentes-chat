import { useTranslation } from "react-i18next";
import { TabStack } from "@/ui/navigation";
import { Paper } from "@/ui/theme";

/** Atividade: a stack whose root has the native large title. */
export default function ActivityStack() {
  const { t } = useTranslation();
  return (
    <Paper>
      <TabStack title={t("mobile.activity.title")} />
    </Paper>
  );
}
