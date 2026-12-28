import { type Issue, useIssueAction, useWikiTree, type WikiPageSummary } from "@agenteschat/client";
import { isOpen } from "@agenteschat/client/lib/issues";
import { toggleTask } from "@agenteschat/client/lib/wiki";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { PAGE_X, Pressable, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useErrorToast, useOrgId } from "../shared/hooks";
import { errorHaptic } from "../shared/parts";
import { WikiDoc } from "../wiki/WikiDoc";
import { openWikiLink } from "../wiki/WikiScreen";
import { writeDescription } from "./useTaskEdits";

/**
 * The description right under what one changes, as the wiki reads a page: headings, nested lists, and boxes that tick
 * with a tap (the text goes back with that line changed). A tap on its words writes it, in the wiki's editor; the "…"
 * has the same for a screen reader, which reads its links and its boxes one by one.
 */
export function TaskDescription({ issue: i }: { issue: Issue }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const action = useIssueAction(orgId);
  const failed = useErrorToast();
  const tree = useWikiTree(orgId);
  // A tick shows at once; the task comes back from the server with it.
  const [sent, setSent] = useState<{ body: string; was: string } | null>(null);
  const body = sent && sent.was === i.description ? sent.body : i.description;
  const write = () => writeDescription(i);
  if (!body.trim()) {
    // What a closed task never had isn't asked for.
    if (!isOpen(i)) return null;
    return (
      <Pressable accessibilityRole="button" onPress={write} style={styles.doc}>
        <Text variant="body" tone="muted">
          {t("mobile.issues.addDescription")}
        </Text>
      </Pressable>
    );
  }
  const toggle = (line: number) => {
    const next = toggleTask(body, line);
    if (next === body) return;
    setSent({ body: next, was: i.description });
    action.mutate(
      { type: "update", id: i.id, patch: { description: next } },
      {
        onError: (err) => {
          setSent(null);
          errorHaptic();
          failed(err);
        },
      },
    );
  };
  return (
    // Held, the system picks its words, and letting go of them opens nothing.
    <Pressable accessible={false} onPress={write} onLongPress={() => {}} style={styles.doc}>
      <WikiDoc body={body} pages={tree.data ?? NO_PAGES} onOpenLink={openWikiLink} onToggleTask={toggle} />
    </Pressable>
  );
}

const NO_PAGES: WikiPageSummary[] = [];
const styles = StyleSheet.create({
  doc: { paddingHorizontal: PAGE_X, paddingTop: SPACE[4], paddingBottom: SPACE[1] },
});
