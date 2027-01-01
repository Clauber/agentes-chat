import { useTranslation } from "react-i18next";
import { TabStack } from "@/ui/navigation";

/** No bar: it is on its way to the search over Conversas from its first frame. */
const NO_BAR = { headerShown: false };

export default function SearchStack() {
  const { t } = useTranslation();
  return <TabStack title={t("mobile.find.title")} root={NO_BAR} />;
}
