import type { ForwardPlace } from "@agenteschat/client/lib/forward";
import { GROUPED_ROW } from "@/ui";
import { AgentFace, Face } from "../shared/Face";
import { ChannelTile } from "../shared/parts";

/** Who or what stands before a place's name, where a message is sent on; `reading`, an agent looks at what it got. */
export const PlaceFace = ({ place, reading = false }: { place: ForwardPlace; reading?: boolean }) =>
  place.kind === "channel" ? (
    <ChannelTile channelId={place.id} size={GROUPED_ROW.lead} />
  ) : place.kind === "agent" ? (
    <AgentFace agentId={place.id} size={GROUPED_ROW.lead} mode={reading ? "think" : "idle"} live={reading} />
  ) : (
    <Face who={{ type: "person", id: place.id }} size={GROUPED_ROW.lead} live={false} />
  );
