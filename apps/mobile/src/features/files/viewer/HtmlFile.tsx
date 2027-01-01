import type { ArtifactDetail } from "@agenteschat/client";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DOCK, Dock, RADIUS, useTheme } from "@/ui";
import { footOver } from "@/ui/dock-shape";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { useFileDock } from "../../live-files/talk/FileDock";
import { PaperBar, usePaper } from "../../shared/PaperPage";
import { supportsDocumentTalk } from "../document-preview";
import { useFileText } from "./file-text";
import { IsolatedPage } from "./IsolatedPage";
import { useFilePage } from "./useFilePage";

/**
 * A page: an HTML file, or one an agent made, which is asked for a change in the glass at its foot (ADR 0208). It runs
 * from under the bar, which says the file's name, to the screen's sides, and scrolls by itself. With the glass there it
 * ends over it: it may hold a bar of its own at its end, which nothing of ours covers.
 */
export function HtmlFile({ detail }: { detail: ArtifactDetail }) {
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const { paper } = usePaper();
  const [{ title, actions }] = useFilePage(detail);
  const { content } = detail;
  const made = content.kind === "html" ? content.html : undefined;
  const text = useFileText(detail, made === undefined);
  const html = made ?? text.data;
  const talks = supportsDocumentTalk("html", detail);
  const talk = useFileDock(talks ? detail : undefined, { edits: made !== undefined && detail.myAccess !== "view" });
  const glass = talks ? (talk.shape ?? talk.rest()) : null;
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <View
        style={[
          styles.fill,
          { marginTop: paper.covers },
          glass && [styles.ends, { marginBottom: footOver(os, insets.bottom) + DOCK.height + SPACE[2] }],
        ]}
      >
        <IsolatedPage
          key={`${detail.id}@${detail.shownVersion}`}
          html={html}
          failed={text.isError}
          error={text.error}
          onRetry={() => void text.refetch()}
        />
        {glass ? <View pointerEvents="none" style={[styles.edge, { borderColor: c.line2 }]} /> : null}
        {/* Its end over Android's navigation bar, on its white (iOS insets the page's own scroll instead). */}
        {!glass && Platform.OS === "android" && html !== undefined ? (
          <View style={[styles.white, { height: insets.bottom }]} />
        ) : null}
      </View>
      <PaperBar paper={paper} title={title} actions={actions} always joined />
      <Dock shape={glass} ground={null} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  white: { backgroundColor: "#fff" },
  // A sheet lying on the page: round where it ends, with a line there, since white on white has no other edge.
  ends: {
    overflow: "hidden",
    borderCurve: "continuous",
    borderBottomLeftRadius: RADIUS.section,
    borderBottomRightRadius: RADIUS.section,
  },
  edge: {
    position: "absolute",
    top: 0,
    bottom: 0,
    // Along the screen's sides it would be one line more.
    left: -1,
    right: -1,
    borderWidth: StyleSheet.hairlineWidth,
    borderTopWidth: 0,
    borderCurve: "continuous",
    borderBottomLeftRadius: RADIUS.section,
    borderBottomRightRadius: RADIUS.section,
  },
});
