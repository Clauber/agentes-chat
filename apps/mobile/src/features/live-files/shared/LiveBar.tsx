import { type ArtifactDetail, type LiveRoom, useAiSharing } from "@agenteschat/client";
import type { TFunction } from "i18next";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, EmptyState, type HeaderAction, type HeaderMenuItem, SCREEN_X, useToast } from "@/ui";
import { landOn } from "@/ui/navigation";
import { askSharing } from "../../ai-sharing/ask";
import { useFileActions } from "../../files/actions";
import { moreAction } from "../../settings/parts";
import { useDirectory } from "../../shared/hooks";
import { PaperBar, usePaper } from "../../shared/PaperPage";
import type { LiveClosed } from "../logic";
import { useOpenFileTalk } from "../talk/hooks";
import { talkKindOf } from "../talk/logic";
import type { LiveDoc } from "./useLiveDoc";

/** Desfazer and Refazer: only this person's changes, never an agent's. */
export const undoItems = (t: TFunction, room: LiveRoom): HeaderMenuItem[] => [
  {
    icon: "undo",
    sf: "arrow.uturn.backward",
    label: t("mobile.live.menu.undo"),
    onPress: () => room.undo.undo(),
  },
  {
    icon: "redo",
    sf: "arrow.uturn.forward",
    label: t("mobile.live.menu.redo"),
    onPress: () => room.undo.redo(),
  },
];

/** A menu's items group by group, each group apart from the one before it. */
export const inSections = (groups: Readonly<Record<string, HeaderMenuItem[]>>): HeaderMenuItem[] =>
  Object.entries(groups).flatMap(([section, items]) => items.map((item) => ({ ...item, section })));

interface LiveActions {
  live: LiveDoc;
  title: string;
  /** The file as the Drive knows it (sharing, the copy to send); its buttons wait for it. */
  detail: ArtifactDetail | undefined;
  /** The screen's own choices, first in the "…". */
  menu?: HeaderMenuItem[];
}

/**
 * A live file's buttons, the same for every kind (ADR 0196): Compartilhar (who else may see and edit it, ADR 0157,
 * 0202) and the "…". In it Pedir para editar while only viewing the file, the screen's own choices and the file's
 * conversation, then Desfazer and Refazer, then Baixar, Enviar cópia (as the Office file other apps open) and Ver no
 * Drive.
 */
export function useLiveActions({ live, title, detail, menu = [] }: LiveActions): HeaderAction[] {
  const { t } = useTranslation();
  const actions = useFileActions(detail);
  const dir = useDirectory();
  const openTalk = useOpenFileTalk(detail);
  const room = live.room;
  const kind = talkKindOf(detail);
  // Only viewing it (ADR 0202): Pedir para editar opens its conversation with the words for who made it, mine to send.
  const asksToEdit = live.mode === "view" && detail?.myAccess === "view";
  // Agents read it, so it opens to read until I allow sending to AI companies (ADR 0346): said once as it opens, and in
  // the "…" from then on.
  const toast = useToast();
  const waitsForYes = useAiSharing().asks && live.mode === "view" && detail !== undefined && !asksToEdit;
  useEffect(() => {
    if (!waitsForYes) return;
    toast({
      title: t("mobile.aiSharing.viewOnly"),
      icon: "lock",
      action: { label: t("mobile.aiSharing.allow"), onPress: () => void askSharing(false) },
    });
  }, [waitsForYes, toast, t]);
  const requestEdit = () => {
    const maker = detail?.createdBy;
    const handle = maker?.type === "person" ? dir.memberById.get(maker.id)?.handle : undefined;
    openTalk({
      text: handle ? `@${handle} ${t("live.shell.requestEditText")}` : t("live.shell.requestEditAnyone"),
    });
  };
  const own: HeaderMenuItem[] = [
    ...(asksToEdit
      ? [{ icon: "pen" as const, sf: "pencil" as const, label: t("live.shell.requestEdit"), onPress: requestEdit }]
      : []),
    ...(waitsForYes
      ? [
          {
            icon: "lock" as const,
            sf: "lock" as const,
            label: t("mobile.aiSharing.allowed"),
            onPress: () => void askSharing(false),
          },
        ]
      : []),
    ...menu.filter((m) => !m.destructive),
    ...(kind
      ? [
          {
            icon: "chat" as const,
            sf: "bubble.left" as const,
            label: t(`live.conversation.title.${kind}`),
            onPress: () => openTalk(),
          },
        ]
      : []),
  ];
  const undo = room && live.mode === "edit" ? undoItems(t, room) : [];
  const file: HeaderMenuItem[] = detail
    ? [
        {
          icon: "download",
          sf: "arrow.down.to.line",
          label: t("artifacts.download"),
          onPress: () => void actions.download(),
        },
        {
          icon: "share",
          sf: "square.and.arrow.up",
          label: t("mobile.files.sendCopy"),
          onPress: () => void actions.share(),
        },
        { icon: "drive", sf: "folder", label: t("mobile.files.drive"), onPress: actions.drive },
      ]
    : [];
  const more = moreAction(title, inSections({ own, undo, file, end: menu.filter((m) => m.destructive) }), {
    label: t("mobile.files.more"),
    cancel: t("mobile.common.cancel"),
  });
  return [
    ...(detail
      ? [
          {
            icon: "personAdd" as const,
            sf: "person.badge.plus" as const,
            label: t("share.button"),
            onPress: actions.shareSheet,
          },
        ]
      : []),
    ...(more ? [{ ...more, disabled: actions.busy !== null }] : []),
  ];
}

/**
 * A live file that can't open: gone or never shared with this person, the session over, or a document no app can
 * read. What happened, and the way back to the Drive.
 */
export function LiveUnavailable({ reason }: { reason: LiveClosed }) {
  const { t } = useTranslation();
  return (
    <View style={styles.middle}>
      <EmptyState
        size="page"
        icon="file"
        title={t(`mobile.live.closed.${reason}`)}
        action={<Button variant="secondary" label={t("mobile.live.closed.toDrive")} onPress={() => landOn("/drive")} />}
      />
    </View>
  );
}

/** The same on the page of its kind (ADR 0339), under the name it had. */
export function ClosedPage({ reason, title }: { reason: LiveClosed; title: string }) {
  const { paper } = usePaper();
  return (
    <>
      <LiveUnavailable reason={reason} />
      <PaperBar paper={paper} title={title} always />
    </>
  );
}

const styles = StyleSheet.create({
  middle: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: SCREEN_X },
});
