import { useLocalSearchParams } from "expo-router";
import { WikiGitConnectScreen } from "@/features/wiki/git/WikiGitConnect";

/** Connecting the wiki to a repository, from one of its folders with `?folder=`. */
export default function WikiGitConnectRoute() {
  const { folder } = useLocalSearchParams<{ folder?: string }>();
  return <WikiGitConnectScreen {...(folder ? { folder } : {})} />;
}
