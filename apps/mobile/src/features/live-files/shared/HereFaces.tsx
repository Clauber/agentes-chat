import type { LivePresent } from "@agenteschat/client";
import { joinNames } from "@agenteschat/client/lib/format";
import type { Peer } from "@agenteschat/live/awareness";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Count, FacePile, useTheme } from "@/ui";
import { Face } from "../../shared/Face";
import { hereFaces } from "../logic";
import { usePeerLook } from "./peers";

/**
 * Whom something in a file is about (a chip, the line of a slide someone is on), beside words that name them: one face
 * over the other, an agent at work in its aura. `ground`: the one solid color behind them, which parts them.
 */
export function PeerFaces({ who, size, ground }: { who: readonly Peer[]; size: number; ground: string }) {
  const { shown, more } = hereFaces(who);
  const works = shown.map((p) => p.user.kind === "agent" && p.state.mode === "editing");
  return (
    <FacePile size={size} ground={ground} more={more} atWork={works}>
      {shown.map(({ user }, i) => (
        <Face
          key={`${user.kind}:${user.id}`}
          who={{ type: user.kind, id: user.id }}
          size={size}
          live={false}
          mode={works[i] ? "run" : "idle"}
        />
      ))}
    </FacePile>
  );
}

/** A card's faces: this many at most, then "+N"; their size, and the ring around each. */
const FACES = 3;
const FACE = 18;
const RING = 2;

/** Who is in a file now, as a screen reader says it, by name as on the web; nothing when nobody is in. */
export function useInItNow(present: readonly LivePresent[] | undefined): string | undefined {
  const { t } = useTranslation();
  const look = usePeerLook();
  if (!present?.length) return undefined;
  return t("live.shell.presence.inNow", {
    names: joinNames(
      present.map((p) => look(p).name),
      t,
    ),
  });
}

/**
 * Who is in a file now, on its card (the Drive's, a message's): up to three faces of 18 overlapping, then "+N", from
 * the presence the cards ask for (`useLivePresence`); whoever edits ringed in their color. Nothing when nobody is in.
 * Read out as one, by name (`useInItNow`): nothing beside them says who they are.
 */
export const PresentFaces = memo(function PresentFaces({
  present,
  ring,
  said = false,
  worded = false,
}: {
  present: readonly LivePresent[] | undefined;
  /** The color behind the faces. */
  ring: string;
  /** Inside a control, which is read as one by its own name and never what is in it: that name says who is in. */
  said?: boolean;
  /** The words beside them say who edits: the faces alone, from the line's own start, with no ring in their color. */
  worded?: boolean;
}) {
  const inItNow = useInItNow(present);
  const look = usePeerLook();
  const { colors } = useTheme();
  if (!present || present.length === 0) return null;
  const shown = present.slice(0, FACES);
  const more = present.length - shown.length;
  return (
    <View
      style={[styles.row, worded && styles.worded]}
      accessible={!said}
      aria-hidden={said}
      accessibilityRole="image"
      accessibilityLabel={inItNow}
    >
      {shown.map((p, i) => {
        const agent = p.kind === "agent";
        const editing = p.mode === "editing";
        // The first of them overlaps nobody.
        const apart = worded && i === 0 ? "transparent" : ring;
        return (
          <View
            key={`${p.kind}:${p.id}`}
            style={[
              styles.face,
              i > 0 && styles.overlap,
              agent ? styles.tile : styles.round,
              { borderColor: editing && !worded ? look({ kind: p.kind, id: p.id }).tint : apart },
            ]}
          >
            <Face
              who={{ type: agent ? "agent" : "person", id: p.id }}
              size={FACE}
              live={false}
              mode={agent && editing ? "run" : "idle"}
            />
          </View>
        );
      })}
      {more > 0 ? (
        <View style={styles.more}>
          <Count value={more} size={11} color={colors.muted} />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  // Its ring's room goes past the line's start and end, where nothing of it is drawn.
  worded: { marginHorizontal: -RING },
  face: { borderWidth: RING },
  overlap: { marginLeft: -6 },
  round: { borderRadius: (FACE + RING * 2) / 2, overflow: "hidden" },
  // An agent's tile keeps its corner: 30% of the side, as every face tile.
  tile: { borderRadius: Math.round((FACE + RING * 2) * 0.3) },
  more: { marginLeft: 4 },
});
