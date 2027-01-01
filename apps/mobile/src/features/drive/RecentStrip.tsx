import type { Artifact, LivePresent } from "@agenteschat/client";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { useAppActive } from "@/lib/useAppActive";
import { CardStrip, STRIP_GAP, useFontScale, usePulse, useReducedMotion, useStripSides } from "@/ui";
import { useContentWidth, useReadableSide } from "@/ui/area";
import { CLOSES_UP, FADE_IN, FADE_IN_LATE, LIFT_OUT } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { fillsPicture } from "../files/page";
import { useFocusHeard } from "../shared/focus";
import { useColors, useSettled } from "../shared/hooks";
import type { FileDoors } from "./DriveRow";
import { FileCard } from "./FileCard";
import { agentWrites, stripFiles } from "./strip";

/** A card's side, which grows with the words, so far; a picture's is a little wider. */
const CARD = 190;
const PICTURE_CARD = 206;
const CARD_GROWS = 1.4;

/**
 * The Drive's last files on top of it, whatever folder they are in: a card each with the top of its own page, the one
 * an agent is writing now leading, and before it the one someone came here to see (`first`).
 *
 * Files change by themselves all the time. While somebody looks at the strip a card keeps its place, at its latest
 * version, and what is new comes in at the end; it is told anew when the place comes in front again, or on a pull.
 */
export function RecentStrip({
  files,
  first,
  presence,
  afresh,
  doors,
}: {
  /** The Drive's last files, the latest first; undefined: not read yet. */
  files: readonly Artifact[] | undefined;
  first: Artifact | null;
  presence: Readonly<Record<string, readonly LivePresent[]>> | undefined;
  /** They are being read again because the person asked. */
  afresh: boolean;
  doors: FileDoors;
}) {
  const { t } = useTranslation();
  const active = useAppActive();
  const looked = useFocusHeard() && active;
  const settled = useSettled(looked);
  const lead = first?.id ?? null;
  const drawn = useRef<{ lead: string | null; files: readonly Artifact[] } | null>(null);
  const still = settled && !afresh && drawn.current?.lead === lead ? drawn.current.files : null;
  const shown = files
    ? stripFiles({ files, writes: (id) => agentWrites(presence?.[id]), first, drawn: still })
    : NOTHING;
  useLayoutEffect(() => {
    drawn.current = files ? { lead, files: shown } : null;
  });
  const reduced = useReducedMotion();
  const moves = reduced ? null : { entering: FADE_IN, exiting: LIFT_OUT, layout: CLOSES_UP };
  const widthOf = useCardWidth();
  return (
    <View>
      {shown.length > 0 ? (
        <Animated.View entering={reduced ? undefined : FADE_IN_LATE} exiting={reduced ? undefined : LIFT_OUT}>
          {/* Led by a file someone came to see, it starts from it. */}
          <CardStrip key={lead ?? "latest"} label={t("mobile.drive.latest")} widths={shown.map(widthOf)}>
            {/* As the whole of them comes and goes none has a motion of its own. In one view: it wraps several children
                one by one, and then none leaves with its own. */}
            <LayoutAnimationConfig skipEntering skipExiting>
              <View collapsable={false} style={styles.cards}>
                {shown.map((file) => (
                  <Animated.View key={file.id} {...moves}>
                    <FileCard
                      artifact={file}
                      width={widthOf(file)}
                      present={presence?.[file.id]}
                      marked={file.id === lead}
                      doors={doors}
                    />
                  </Animated.View>
                ))}
              </View>
            </LayoutAnimationConfig>
          </CardStrip>
        </Animated.View>
      ) : null}
    </View>
  );
}

const NOTHING: readonly Artifact[] = [];

/** How wide a file's card is in the strip: told by what the file is, so its page's arrival never moves the others. */
function useCardWidth(): (file: Artifact) => number {
  const page = useContentWidth() - 2 * useReadableSide();
  const grows = Math.min(useFontScale(), CARD_GROWS);
  return (file) => Math.min(page, Math.round((fillsPicture(file, null) ? PICTURE_CARD : CARD) * grows));
}

/** The strip's shape while the files are read for the first time: two cards and the next one's edge. */
export function RecentBones() {
  const c = useColors();
  const pulse = usePulse();
  const { box, edges } = useStripSides();
  const bone = [styles.bone, { width: CARD, backgroundColor: c.plate }];
  return (
    <Animated.View
      style={[styles.bones, box, edges, pulse]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={bone} />
      <View style={bone} />
      <View style={bone} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cards: { flexDirection: "row", gap: STRIP_GAP },
  bones: {
    flexDirection: "row",
    overflow: "hidden",
    gap: STRIP_GAP,
    paddingTop: SPACE[2],
    paddingBottom: SPACE[3],
  },
  bone: { height: 180, flexShrink: 0, borderRadius: 20, borderBottomLeftRadius: 6, borderCurve: "continuous" },
});
