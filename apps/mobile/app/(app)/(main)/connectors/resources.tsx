import { useLocalSearchParams } from "expo-router";
import { ResourcesScreen } from "@/features/connectors/ResourcesScreen";

/** "Ad accounts and Pages" of a connection (`id`), pushed over its screen; `fresh=1`: connecting's last step. */
export default function ConnectorResourcesRoute() {
  const { id, fresh } = useLocalSearchParams<{ id: string; fresh?: string }>();
  return <ResourcesScreen connectionId={id ?? ""} fresh={fresh === "1"} />;
}
