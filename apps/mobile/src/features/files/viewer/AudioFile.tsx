import type { ArtifactDetail } from "@agenteschat/client";
import { StyleSheet, View } from "react-native";
import { PAGE_X } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { PaperScreen } from "../../shared/PaperScreen";
import { FileVoice } from "../FileVoice";
import { NothingToShow } from "./NoPreview";
import { useFilePage } from "./useFilePage";

/** A sound, in the player of a voice message. One this phone can't play opens in another app. */
export function AudioFile({ detail }: { detail: ArtifactDetail }) {
  const [page, file] = useFilePage(detail);
  const { content } = detail;
  return (
    <PaperScreen {...page}>
      <View style={styles.sound}>
        <FileVoice
          id={detail.id}
          name={detail.title}
          version={detail.shownVersion}
          wave={content.kind === "file" ? content.wave : undefined}
          fallback={<NothingToShow file={file} />}
        />
      </View>
    </PaperScreen>
  );
}

// A card, so further under the page's facts than words stand.
const styles = StyleSheet.create({ sound: { paddingHorizontal: PAGE_X, paddingTop: SPACE[2] } });
