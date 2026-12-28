import { useTranslation } from "react-i18next";
import { TabStack } from "@/ui/navigation";
import { Paper } from "@/ui/theme";

/** Drive: a stack whose root has the native large title. */
export default function DriveStack() {
  const { t } = useTranslation();
  return (
    <Paper>
      <TabStack title={t("mobile.drive.title")} />
    </Paper>
  );
}
