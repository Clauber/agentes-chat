import type { LiveKind } from "@agenteschat/client";
import { upperFirst } from "@agenteschat/client/lib/format";
import type { Peer } from "@agenteschat/live/awareness";
import { useTranslation } from "react-i18next";
import { pickOne } from "../../shared/PickerSheet";
import { peerWhere } from "../logic";
import { followingIn, setFollowing } from "./follow";
import { usePeerLook, useWhereText } from "./peers";
import type { LiveDoc } from "./useLiveDoc";

/**
 * To where someone else in a file is, from the words that name them (ADR 0196 §5, ADR 0339): the page goes there and
 * with them from then on, as its `Lead` says. Of several, with the one picked: each stands there with what they do.
 */
export function useGoToThem({ room }: Pick<LiveDoc, "room">, kind: LiveKind) {
  const { t, i18n } = useTranslation();
  const look = usePeerLook();
  const where = useWhereText();
  return async (them: readonly Peer[]) => {
    if (!room) return;
    const { fileId, doc } = room;
    const one =
      them.length === 1
        ? them[0]?.clientId
        : await pickOne({
            title: t("mobile.live.here.title"),
            value: String(followingIn(fileId)),
            options: them.map(({ clientId, user, state }) => ({
              key: String(clientId),
              label: look(user).name,
              sub: upperFirst(where(peerWhere(doc, kind, { state })), i18n.language),
              leading:
                user.kind === "agent" ? { kind: "agent", agentId: user.id } : { kind: "person", userId: user.id },
            })),
          });
    if (one) setFollowing(fileId, Number(one));
  };
}
