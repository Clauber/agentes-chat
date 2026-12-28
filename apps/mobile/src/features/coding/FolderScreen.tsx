import { useCodeFiles, useCodeSession } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { SCREEN_X, SkeletonList } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { splitPath } from "./logic";
import { FilesPane } from "./SessionCodeScreen";

/**
 * A folder of a session's worktree (ADR 0215), pushed from Files as the system's Files app goes into a folder: its
 * name in the bar and where it is under it, its folders and files, and the search over the whole worktree.
 */
export function FolderScreen({ sessionId, dir }: { sessionId: string; dir: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const read = useCodeSession(orgId, sessionId);
  const session = read.data;
  const files = useCodeFiles(orgId, sessionId, true, session?.work === "working");
  const pull = usePullRefresh(files.refetch);
  const { name, dir: parent } = splitPath(dir);
  return (
    <PaperScreen title={name || t("codeSessions.files.label")} {...(parent ? { subtitle: parent } : {})} pull={pull}>
      <View style={styles.body}>
        {session ? (
          <FilesPane session={session} files={files} dir={dir} />
        ) : read.isError ? (
          <LoadFailed error={read.error} onRetry={() => void read.refetch()} />
        ) : (
          <SkeletonList rows={6} />
        )}
      </View>
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: SCREEN_X },
});
