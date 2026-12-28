import { type LiveRoom, useLivePeers } from "@agenteschat/client";
import { namesText } from "@agenteschat/client/lib/format";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { CHROME_MAX_SCALE, Text, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { PeerFaces } from "../shared/HereFaces";
import { usePeerLook } from "../shared/peers";
import { peersBySlide } from "./logic";

const LINE = 20;
/** What the line takes under its slide. */
export const SLIDE_LINE = SPACE[2] + LINE;

/**
 * The line under a slide: what one must know of it at its start, and whoever else is on it at its end, by face and
 * name. It keeps its place with nothing to say, so nothing under it moves as people come and go.
 */
export function SlideLine({
  room,
  slideId,
  children,
}: {
  room: LiveRoom | null;
  slideId: string;
  children?: ReactNode;
}) {
  return (
    <View style={styles.line}>
      {children}
      <Who room={room} slideId={slideId} />
    </View>
  );
}

function Who({ room, slideId }: { room: LiveRoom | null; slideId: string }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const look = usePeerLook();
  const peers = useLivePeers(room);
  const who = peersBySlide(peers).get(slideId);
  if (!who) return null;
  const names = who.map((p) => look(p.user).name);
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={t("mobile.live.now.here", {
        count: names.length,
        names: namesText(t, names, 3, names.length),
      })}
      style={styles.who}
    >
      <PeerFaces who={who} size={LINE} ground={c.bg} />
      <Text variant="footnote" tone="muted" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
        {namesText(t, names, 1, names.length)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { height: LINE, marginTop: SPACE[2], flexDirection: "row", alignItems: "center", gap: SPACE[1] },
  who: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE[1] },
});
