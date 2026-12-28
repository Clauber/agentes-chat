import { type ArtifactDetail, isLiveFileKind, type LiveKind, type LiveRoom, useArtifact } from "@agenteschat/client";
import { useEffect } from "react";
import { router } from "@/ui/navigation";
import { type LiveClosed, liveClosed } from "../logic";
import { liveRoute } from "../routes";
import { useTalkFocus } from "../talk/hooks";
import { type LiveDoc, useLiveDoc } from "./useLiveDoc";

export interface LiveFile {
  live: LiveDoc;
  /** The file as the Drive knows it. */
  detail: ArtifactDetail | undefined;
  title: string;
  /** Why it can't be opened, null while it can. */
  closed: LiveClosed | null;
  /** The file itself, null until it is here. */
  room: LiveRoom | null;
}

/**
 * A live file as the screen of its kind opens it (ADR 0196 §9). A link that named another screen than its kind's (or a
 * file that isn't a live one) gives way to the right one. `focusId`: a message of its conversation to open at.
 */
export function useLiveFile(id: string, kind: LiveKind, focusId: string | null): LiveFile {
  const live = useLiveDoc(id, { kind });
  const detail = useArtifact(live.orgId, id).data;
  useTalkFocus(detail, focusId);
  const room = live.room && live.loaded ? live.room : null;
  const its = detail?.kind ?? room?.kind;
  useEffect(() => {
    if (!its || its === kind) return;
    if (isLiveFileKind(its)) router.replace(liveRoute(its, id));
    else router.replace({ pathname: "/file/[id]", params: { id } });
  }, [its, kind, id]);
  return {
    live,
    detail,
    title: detail?.title ?? "",
    closed: liveClosed(live),
    room: room?.kind === kind ? room : null,
  };
}
