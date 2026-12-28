import { type LiveRoom, useLivePeers } from "@agenteschat/client";
import type { CanvasView } from "@agenteschat/live/canvas";
import { memo } from "react";
import { useDerivedValue } from "react-native-reanimated";
import { LivePointer } from "../shared/LivePointer";
import { usePeerLook } from "../shared/peers";
import { NOTHING, ringsOf } from "./hand";
import { peerPicks, peerPointers } from "./logic";
import { RingMark } from "./Marks";
import type { PlaneCamera } from "./plane-camera";

/*
 * Everyone else on a canvas (ADR 0196 §5): what they have chosen, ringed in their colour with their face, and where
 * they point. They hear of them by themselves: nothing else is drawn again as someone moves.
 */

/** Among the marks over the things of the canvas, laid out at `k`. */
export const OthersPicks = memo(function OthersPicks({
  room,
  view,
  k,
  camera,
}: {
  room: LiveRoom;
  view: CanvasView;
  k: number;
  camera: PlaneCamera;
}) {
  const look = usePeerLook();
  return peerPicks(useLivePeers(room), view.byId).flatMap(({ peer: { clientId, user }, ids }) => {
    const { tint } = look(user);
    const who = { type: user.kind === "agent" ? ("agent" as const) : ("person" as const), id: user.id };
    return ringsOf(ids, view, NOTHING).map((ring, i) => (
      <RingMark
        key={`${clientId} ${ring.key}`}
        ring={ring}
        k={k}
        zoom={camera.zoom}
        lift={null}
        veil={null}
        tint={tint}
        // Their face stands once, on the first of them.
        who={i === 0 ? who : undefined}
      />
    ));
  });
});

/** Over it all. */
export const OthersPointers = memo(function OthersPointers({ room, camera }: { room: LiveRoom; camera: PlaneCamera }) {
  const look = usePeerLook();
  const { cam } = camera;
  const view = useDerivedValue(() => ({ ...cam.get(), width: 1, height: 1 }), [cam]);
  return peerPointers(useLivePeers(room)).map(({ peer: { clientId, user }, at }) => (
    <LivePointer key={clientId} user={user} {...look(user)} at={at} view={view} />
  ));
});
