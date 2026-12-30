import { Redirect, useLocalSearchParams } from "expo-router";
import { WikiGitJoinScreen } from "@/features/wiki/git/WikiGitJoin";

/** Joining the two versions of a page that changed in the wiki and in its repository (`?id=`, the conflict's). */
export default function WikiGitJoinRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  if (!id) return <Redirect href="/wiki-git-sync" />;
  return <WikiGitJoinScreen key={id} id={id} />;
}
