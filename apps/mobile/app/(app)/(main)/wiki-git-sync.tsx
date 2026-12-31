import { useLocalSearchParams } from "expo-router";
import { WikiGitSyncScreen } from "@/features/wiki/git/WikiGitSyncScreen";

/** The wiki's Git sync, or one folder's of several (`?sync=`). */
export default function WikiGitSyncRoute() {
  const { sync } = useLocalSearchParams<{ sync?: string }>();
  return <WikiGitSyncScreen {...(sync ? { at: sync } : {})} />;
}
