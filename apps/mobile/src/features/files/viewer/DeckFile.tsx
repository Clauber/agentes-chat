import { type ArtifactDetail, useOfficePreview } from "@agenteschat/client";
import type { DeckData } from "@agenteschat/live/office";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { appHeaders, lastCookie } from "@/lib/auth";
import { CHROME_MAX_SCALE, PAGE_X, Text } from "@/ui";
import { useContentWidth, useReadableSide } from "@/ui/pane";
import { SPACE } from "@/ui/rhythm";
import type { SketchPicture, SketchSlide } from "../../live-files/shared/LiveCover";
import { slideHeight } from "../../live-files/slides/logic";
import { SLIDE_LINE } from "../../live-files/slides/SlideLine";
import { SlideBones, useSlideFrame } from "../../live-files/slides/SlidePaper";
import { SlideView } from "../../live-files/slides/SlideView";
import { LoadFailed } from "../../shared/FirstUse";
import { useOrgId } from "../../shared/hooks";
import { PaperList } from "../../shared/PaperList";
import { useEditAs } from "./useEditAs";
import { useFilePage } from "./useFilePage";

/** Under a slide, the line with its number, then what parts it from the next one: a presentation's own (`DeckPage`). */
const UNDER = SLIDE_LINE + SPACE[4];

const NONE: SketchSlide[] = [];

/** A deck's slides as sketches draw them, but the ones its presentation skips: pictures by their media name. */
function deckSketches(deck: DeckData): SketchSlide[] {
  return deck.slides
    .filter((s) => !s.hidden)
    .map((s) => ({
      ...(s.bg ? { bg: typeof s.bg === "string" ? s.bg : { asset: s.bg.media } } : {}),
      elements: s.elements.map(({ media, ...el }) => (media ? { ...el, asset: media } : el)),
    }));
}

/** An uploaded presentation as the server read it (ADR 0198): its slides one under the other, to be read. */
export function DeckFile({ detail }: { detail: ArtifactDetail }) {
  const preview = useOfficePreview(useOrgId(), detail.id, detail.shownVersion);
  const deck = preview.data?.kind === "deck" ? preview.data.deck : null;
  const [page] = useFilePage(detail);
  const foot = useEditAs(detail, "deck");
  const slides = useMemo(() => (deck ? deckSketches(deck) : NONE), [deck]);
  const picture = useMemo<SketchPicture>(() => {
    const headers = appHeaders(lastCookie());
    return (name) => {
      const url = deck?.media[name]?.url;
      return url ? { uri: url, headers } : null;
    };
  }, [deck]);
  const width = useContentWidth() - (PAGE_X + useReadableSide()) * 2;
  const frame = useSlideFrame(width);
  const step = Math.round(slideHeight(width, deck ?? undefined)) + UNDER;
  return (
    <PaperList
      {...page}
      foot={foot}
      side={PAGE_X}
      head={<View style={styles.first} />}
      data={slides}
      extraData={frame}
      keyExtractor={(_, i) => String(i)}
      initialNumToRender={3}
      maxToRenderPerBatch={3}
      windowSize={7}
      renderItem={({ item, index }) => (
        <View style={{ height: step }}>
          <View style={frame}>
            <SlideView
              theme={deck?.theme}
              slide={item}
              width={width}
              {...(deck ? { deck } : {})}
              picture={picture}
              mode="thumb"
              radius={0}
              spoken
            />
          </View>
          <View style={styles.line}>
            <Text variant="footnote" tone="muted" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.number}>
              {index + 1}
            </Text>
          </View>
        </View>
      )}
      ListEmptyComponent={
        preview.isError || (preview.data && !deck) ? (
          <LoadFailed
            size="page"
            error={preview.error ?? undefined}
            busy={preview.isFetching}
            onRetry={() => void preview.refetch()}
          />
        ) : deck ? undefined : (
          <SlideBones width={width} step={step} count={3} />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  // As far under the page's facts as in a presentation of ours.
  first: { height: SPACE[4] },
  line: { height: SLIDE_LINE, paddingTop: SPACE[2], justifyContent: "center" },
  number: { fontVariant: ["tabular-nums"] },
});
