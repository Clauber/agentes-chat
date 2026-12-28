import { useLivePeers } from "@agenteschat/client";
import type { Peer, PeerState } from "@agenteschat/live/awareness";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DOCK } from "@/ui";
import { footOver } from "@/ui/dock-shape";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { useLatest } from "../../shared/parts";
import { setFollowing, useFollowed } from "./follow";
import { type Here, HereIsland } from "./HereIsland";
import { usePeerLook } from "./peers";
import type { LiveDoc } from "./useLiveDoc";

/**
 * Whom this person follows in a file (ADR 0196 §5), over the page's glass, with the way to stop: the page goes wherever
 * they go. It hears of everyone by itself, so the page isn't drawn again as they move. Place it after the `Dock`.
 */
export function Lead({
  live,
  fileId,
  quiet,
  over = DOCK.height,
  place,
  onGo,
  besides,
}: {
  live: LiveDoc;
  fileId: string;
  /** The person is writing. */
  quiet: boolean;
  /** How tall the glass it stands over is. */
  over?: number;
  /** What tells where someone is from where they were, null while they are nowhere in it. */
  place: (state: PeerState) => string | null | undefined;
  onGo: (state: PeerState) => void;
  /** While nobody is followed, who else there is something to say of. */
  besides?: (peers: readonly Peer[]) => Here | null;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const look = usePeerLook();
  const peers = useLivePeers(live.room);
  const followed = useFollowed(live, fileId, peers);
  const at = followed && place(followed.state);
  const go = useLatest(() => followed && onGo(followed.state));
  useEffect(() => {
    if (at) go();
  }, [at, go]);
  const here = followed
    ? {
        who: followed.user,
        words: t("mobile.live.here.followingName", { name: look(followed.user).name }),
        action: t("mobile.live.here.stop"),
        onAction: () => setFollowing(fileId, null),
      }
    : (besides?.(peers) ?? null);
  return <HereIsland here={quiet ? null : here} bottom={footOver(os, insets.bottom) + over + SPACE[3]} />;
}
