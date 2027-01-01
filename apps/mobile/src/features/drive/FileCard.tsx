import type { Artifact, LivePresent } from "@agenteschat/client";
import { agentTones } from "@agenteschat/ui/sky/math";
import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { Icon, PressScale, Text, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useOpenBeside } from "../columns/store";
import { PAGE_UNREAD, PageInside, PageShade, useFilePage } from "../files/FilePreview";
import { fileRoute } from "../files/logic";
import { fillsPicture } from "../files/page";
import { PresentFaces } from "../live-files/shared/HereFaces";
import { useDirectory } from "../shared/hooks";
import { agentLook } from "../shared/logic";
import type { FileDoors } from "./DriveRow";
import { useFileSays } from "./file-says";
import { driveRef } from "./logic";

/** How much of its page a card shows. */
const PAGE = 120;
/** How tall the faces of who writes in it stand on their line. */
const FACES = 18;

/**
 * A file as a card (ADR 0339), over the Drive's list and in its grid: the top of its page as large as it reads, its
 * name, and who changed it last or is changing it now. While an agent writes in a page that shows all of it, a caret in
 * the agent's colour stands after the last words.
 */
export const FileCard = memo(function FileCard({
  artifact: a,
  width,
  present,
  marked: asked = false,
  doors,
}: {
  artifact: Artifact;
  width: number;
  present?: readonly LivePresent[] | undefined;
  /** The one someone came to the Drive to see. */
  marked?: boolean;
  doors: FileDoors;
}) {
  const { colors: c, scheme } = useTheme();
  const says = useFileSays(a, present);
  const { page, detail } = useFilePage(a);
  const fills = fillsPicture(a, page);
  const writer = says.editing.find((one) => one.kind === "agent");
  const agent = useDirectory().anyAgent(writer?.id ?? "");
  const open = useOpenBeside(fileRoute(driveRef(a)));
  const marked = asked || open;
  const edge = marked ? `0px 0px 0px 2px ${c.ink}` : `0px 0px 0px 0.5px ${c.line2}`;
  return (
    <PressScale
      to={0.97}
      haptic={false}
      onPress={() => doors.open(a)}
      onLongPress={() => doors.hold(a)}
      accessibilityRole="button"
      accessibilityLabel={says.said}
      accessibilityActions={[says.more]}
      onAccessibilityAction={() => doors.hold(a)}
      accessibilityState={{ selected: marked }}
      style={[styles.card, { width, backgroundColor: scheme === "dark" ? c.raised : c.bg, boxShadow: edge }]}
    >
      <View
        {...PAGE_UNREAD}
        style={[styles.page, { backgroundColor: fills ? c.sunken : "#ffffff", borderColor: c.separator }]}
      >
        <PageInside
          artifact={a}
          page={page}
          detail={detail}
          width={width}
          height={PAGE}
          caret={writer ? agentTones(agentLook(agent).color)[2] : undefined}
        />
        {fills ? null : <PageShade />}
      </View>
      <View style={styles.foot}>
        <Text variant="cardTitle" numberOfLines={1}>
          {a.title}
        </Text>
        <View style={styles.by}>
          {says.editing.length > 0 ? (
            <View style={styles.faces}>
              <PresentFaces present={says.editing} ring={scheme === "dark" ? c.raised : c.bg} said worded />
            </View>
          ) : null}
          <Text
            variant="footnote"
            tone={says.editing.length > 0 ? "ink2" : "muted"}
            numberOfLines={1}
            style={styles.words}
          >
            {says.line}
          </Text>
          {says.whose ? <Icon name="lock" size={12} color={c.faint} /> : null}
        </View>
      </View>
    </PressScale>
  );
});

const styles = StyleSheet.create({
  // The app's own card, as the ones over Agentes: its corner tight at its lower left.
  card: { borderRadius: 20, borderBottomLeftRadius: 6, borderCurve: "continuous" },
  page: {
    height: PAGE,
    overflow: "hidden",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderCurve: "continuous",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // The name stands under its page's own words, which begin as far from the card's edge.
  foot: { paddingTop: SPACE[2], paddingBottom: SPACE[3], paddingHorizontal: SPACE[3] },
  // As tall with a face as without, so one card of a strip never stands taller than the next.
  by: { flexDirection: "row", alignItems: "center", gap: SPACE[1], minHeight: FACES },
  faces: { height: FACES, justifyContent: "center" },
  words: { flexShrink: 1 },
});
