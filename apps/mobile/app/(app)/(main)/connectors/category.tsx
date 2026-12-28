import { useLocalSearchParams } from "expo-router";
import { CategoryScreen } from "@/features/connectors/CategoryScreen";

/** A category's every app (`c`), pushed from its shelf's "Ver todos" in the app store; `personal=1` on Pessoal. */
export default function ConnectorCategoryRoute() {
  const { c, personal } = useLocalSearchParams<{ c?: string; personal?: string }>();
  return <CategoryScreen category={c ?? ""} personal={personal === "1"} />;
}
