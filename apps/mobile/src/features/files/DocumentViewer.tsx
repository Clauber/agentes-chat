import { type ArtifactDetail, isLiveFileKind, useArtifact } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { mediaKindOfArtifact } from "@agenteschat/client/lib/files";
import { useNavigation } from "expo-router";
import { type ComponentType, useEffect, useLayoutEffect, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { router } from "@/ui/navigation";
import { liveRoute } from "../live-files/routes";
import { ClosedPage } from "../live-files/shared/LiveBar";
import { useTalkFocus } from "../live-files/talk/hooks";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useOrgId } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { SheetHostProvider } from "../shared/SheetHost";
import { PageBones } from "../shared/TextBones";
import { documentTooLarge, supportsDocumentTalk } from "./document-preview";
import { type FileView, fileInfo, fileRoute } from "./logic";
import { openFile } from "./open";
import { AudioFile } from "./viewer/AudioFile";
import { DeckFile } from "./viewer/DeckFile";
import { DiffFile } from "./viewer/DiffFile";
import { HtmlFile } from "./viewer/HtmlFile";
import { MarkdownFile } from "./viewer/MarkdownFile";
import { NoPreview } from "./viewer/NoPreview";
import { PdfFile } from "./viewer/PdfFile";
import { SheetFile } from "./viewer/SheetFile";
import { TextFile } from "./viewer/TextFile";
import { WordFile } from "./viewer/WordFile";

interface DocumentProps {
  id: string;
  version?: number;
  /**
   * A message of the file's conversation to open at (`?m=`, ADR 0199): handed on to a live file's own screen, opened
   * over a PDF, or the conversation itself for a picture or a video (ADR 0208).
   */
  focusId?: string | null;
}

/** The page of each kind of file. Any other says that it opens in another app. */
const PAGES: Partial<Record<FileView, ComponentType<{ detail: ArtifactDetail }>>> = {
  markdown: MarkdownFile,
  text: TextFile,
  diff: DiffFile,
  html: HtmlFile,
  word: WordFile,
  deck: DeckFile,
  sheet: SheetFile,
  pdf: PdfFile,
  audio: AudioFile,
};

/** A finger takes what these show sideways too: only the screen's own edge goes back from them. */
const SIDEWAYS: ReadonlySet<FileView> = new Set(["pdf", "sheet"]);

/**
 * A file opened from a message, the Drive or a link, on a page of its own (ADR 0339): its name as the title, what one
 * must know of it under that, a copy to send and its menu in the bar (`useFilePage`), and under them the file itself,
 * as its kind reads best (`PAGES`). A new version of it takes the place of the one shown.
 *
 * Pictures and videos open straight in the picture viewer (`openFile`) and live files on their own screens (ADR 0196).
 * One reached here anyway, by a link that didn't say what it was, goes on there, and a link to a message of a picture's
 * or a video's conversation opens the viewer with that conversation over it (ADR 0208).
 */
export function DocumentViewer(props: DocumentProps) {
  return (
    <SheetHostProvider>
      <Document {...props} />
    </SheetHostProvider>
  );
}

function Document({ id, version, focusId = null }: DocumentProps) {
  const c = useColors();
  const query = useArtifact(useOrgId(), id, version);
  const detail = query.data;
  const { info, tooLarge } = useMemo(() => {
    const read = detail ? fileInfo(detail) : null;
    const html = detail?.content.kind === "html" ? detail.content.html : undefined;
    return { info: read, tooLarge: documentTooLarge(read, html) };
  }, [detail]);
  const media = info?.view === "image" || info?.view === "video" || info?.view === "live";
  useEffect(() => {
    if (!media || !detail) return;
    if (isLiveFileKind(detail.kind)) router.replace(liveRoute(detail.kind, detail.id, focusId));
    // A picture's or a video's: the viewer, its conversation pushed over it at the message (ADR 0208).
    else if (focusId && mediaKindOfArtifact(detail)) {
      const route = fileRoute({ id: detail.id, detail });
      router.replace({ ...route, params: { ...route.params, m: focusId } });
    } else openFile({ id: detail.id, detail }, undefined, { replace: true });
  }, [media, detail, focusId]);
  // A link to a message of a PDF's or a page's conversation opens it over the file.
  useTalkFocus(supportsDocumentTalk(info?.view, detail) ? detail : undefined, focusId);
  const navigation = useNavigation();
  const sideways = info !== null && SIDEWAYS.has(info.view);
  useLayoutEffect(() => {
    if (sideways) navigation.setOptions({ fullScreenGestureEnabled: false });
  }, [navigation, sideways]);

  if (query.isError && !detail)
    return isGone(query.error) ? (
      <View style={[styles.page, { backgroundColor: c.bg }]}>
        <ClosedPage reason="missing" title="" />
      </View>
    ) : (
      <PaperScreen title="">
        <LoadFailed size="page" error={query.error} busy={query.isFetching} onRetry={() => void query.refetch()} />
      </PaperScreen>
    );
  if (!detail || !info || media)
    return (
      <PaperScreen title=" " chips={<View />}>
        <PageBones />
      </PaperScreen>
    );
  const key = `${detail.id}@${detail.shownVersion}`;
  if (tooLarge) return <NoPreview key={key} detail={detail} tooLarge />;
  const Page = PAGES[info.view] ?? NoPreview;
  return <Page key={key} detail={detail} />;
}

const styles = StyleSheet.create({ page: { flex: 1 } });
