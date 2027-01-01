import { type ArtifactDetail, useOfficePreview } from "@agenteschat/client";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFontScale, useTheme } from "@/ui";
import { BarFade } from "@/ui/BarFade";
import { BUTTON_SIZES } from "@/ui/Button";
import { dockRoom } from "@/ui/dock-shape";
import { NavBarScrim } from "@/ui/navigation";
import { PageFoot } from "@/ui/PageFoot";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { CONTENT_MAX_SCALE } from "@/ui/type-scale";
import { useOrgId } from "../../shared/hooks";
import { PaperBar, usePaper } from "../../shared/PaperPage";
import { IsolatedPage } from "./IsolatedPage";
import { useEditAs } from "./useEditAs";
import { useFilePage } from "./useFilePage";
import { wordLook } from "./word-look";

/**
 * A Word document as the server read it (ADR 0198): clean HTML, drawn apart from the app as an agent's page is, and
 * read as a page of ours (`wordLook`), which goes under the bar and under its one action.
 */
export function WordFile({ detail }: { detail: ArtifactDetail }) {
  const { colors: c } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const { paper } = usePaper();
  const [{ title, actions }] = useFilePage(detail);
  const preview = useOfficePreview(useOrgId(), detail.id, detail.shownVersion);
  const html = preview.data?.kind === "document" ? preview.data.html : undefined;
  const foot = useEditAs(detail, "document");
  const [button, setButton] = useState<number>(BUTTON_SIZES.md.height);
  const scale = Math.min(useFontScale(), CONTENT_MAX_SCALE);
  const stands = foot ? dockRoom(os, bottom, BUTTON_SIZES.md.height) : bottom;
  // An iPhone's web view keeps clear of the home indicator by itself.
  const end = stands - (os === "ios" ? bottom : 0) + SPACE[6];
  const look = useMemo(() => wordLook(c, scale, end), [c, scale, end]);
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <View style={[styles.fill, { marginTop: paper.covers }]}>
        <IsolatedPage
          key={`${detail.id}@${detail.shownVersion}`}
          html={html}
          failed={preview.isError || (preview.data !== undefined && html === undefined)}
          error={preview.error}
          onRetry={() => void preview.refetch()}
          look={look}
        />
      </View>
      <BarFade color={c.bg} bar={paper.covers} ownGround />
      {foot ? (
        <PageFoot height={button} onHeight={setButton}>
          {foot}
        </PageFoot>
      ) : (
        <NavBarScrim color={c.bg} />
      )}
      <PaperBar paper={paper} title={title} actions={actions} always joined />
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
