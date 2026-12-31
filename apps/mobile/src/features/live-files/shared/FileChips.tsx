import { type ArtifactDetail, type LiveKind, useLivePeers } from "@agenteschat/client";
import { namesText } from "@agenteschat/client/lib/format";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard } from "react-native";
import { ChipSlot, Icon, type IconName, PageChip, useChipGround, useChipsFloat } from "@/ui";
import { useLastChange } from "../../drive/file-says";
import { Face } from "../../shared/Face";
import { onceDrawn } from "../../shared/KeepsKeys";
import { PeerFaces } from "./HereFaces";
import { usePeerLook } from "./peers";
import { useGoToThem } from "./useGoToThem";
import type { LiveDoc } from "./useLiveDoc";
import { useLiveStatus } from "./useLiveStatus";

/** A face in a chip, and the names it says before "+2". */
const FACE = 22;
const NAMES = 2;

/** What whoever changes a file is said to do, by its kind. */
const DOES = {
  document: "mobile.live.now.document",
  canvas: "mobile.live.now.canvas",
  spreadsheet: "mobile.drive.editing",
  slides: "mobile.drive.editing",
} as const satisfies Record<LiveKind, string>;

const STATUS_ICON = { readOnly: "eye", offline: "wifi", offlineKept: "wifi" } as const satisfies Record<
  string,
  IconName
>;

const letsGoOfKeys = (then: () => void) => {
  Keyboard.dismiss();
  onceDrawn(then);
};

/**
 * What stands under a live file's title (ADR 0339, ADR 0196 §5): what the person must know of it (read only, no
 * connection), who is changing it now and who else has it open, by face and name, each leading to where they are in it;
 * while nobody changes it, who did last and when, unless they float over the file itself. `children`: the page's own
 * one thing to do, first among them.
 */
export function FileChips({
  live,
  kind,
  detail,
  from,
  leaves = letsGoOfKeys,
  children,
}: {
  live: LiveDoc;
  kind: LiveKind;
  /** The file as the Drive knows it. */
  detail: ArtifactDetail | undefined;
  /** The Office file it was made from, by name, and how that is said whole ("Imported from Plan.docx by Ada"). */
  from?: { name: string; said: string } | undefined;
  /** Ends the writing before the page goes to them. */
  leaves?: (then: () => void) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const look = usePeerLook();
  const lastChange = useLastChange();
  const status = useLiveStatus(live);
  const ground = useChipGround();
  const floats = useChipsFloat();
  const goTo = useGoToThem(live, kind);
  const others = useLivePeers(live.room).filter((p) => !p.self);
  const groups = [
    { key: "changing", says: DOES[kind], who: others.filter((p) => p.state.mode === "editing") },
    { key: "looking", says: "mobile.live.now.here", who: others.filter((p) => p.state.mode !== "editing") },
  ] as const;
  const [changing] = groups;
  const last = detail && !floats && changing.who.length === 0 ? detail : null;
  return (
    <>
      {children}
      <ChipSlot>
        {status ? (
          <PageChip
            label={t(`mobile.live.status.${status}`)}
            leading={(color) => <Icon name={STATUS_ICON[status]} size={18} color={color} />}
          />
        ) : null}
      </ChipSlot>
      <ChipSlot>
        {last ? (
          <PageChip label={lastChange(last)} leading={<Face who={last.updatedBy} size={FACE} live={false} />} />
        ) : null}
      </ChipSlot>
      {groups.map(({ key, says, who }) => {
        const names = who.map((p) => look(p.user).name);
        const label = t(says, { count: who.length, names: namesText(t, names, NAMES, who.length) });
        return (
          <ChipSlot key={key}>
            {who.length > 0 ? (
              <PageChip
                label={label}
                said={who.length === 1 ? `${label}, ${t("live.shell.presence.follow")}` : undefined}
                leading={<PeerFaces who={who} size={FACE} ground={ground} />}
                onPress={() => leaves(() => goTo(who))}
              />
            ) : null}
          </ChipSlot>
        );
      })}
      {from ? (
        <PageChip label={from.name} said={from.said} leading={(color) => <Icon name="doc" size={18} color={color} />} />
      ) : null}
    </>
  );
}
