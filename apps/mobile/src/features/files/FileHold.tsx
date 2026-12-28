import type { ArtifactDetail } from "@agenteschat/client";
import { type ReactNode, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useScreenReaderOn } from "@/lib/screen-reader";
import { sfSymbolOf } from "@/ui/icons.sf";
import { HAS_SYSTEM_MENU, SystemMenu, SystemMenuActions, useMenuClose } from "@/ui/SystemMenu";
import { useHoldParts } from "../chat/hold/store";
import { chooseAction } from "../settings/parts";
import { useFileActions } from "./actions";
import { type FileRef, fileInfo, fileMenuOf } from "./logic";
import { openFile } from "./open";

interface HeldFile {
  file: FileRef & { title: string };
  detail: ArtifactDetail | undefined;
  /** A photo or video can open in place, among its siblings. */
  onOpen?: () => void;
}

type HoldProps = HeldFile & { children: (onHold: (() => void) | undefined) => ReactNode };

function useFileChoices({ file, detail, onOpen }: HeldFile) {
  const { t } = useTranslation();
  const actions = useFileActions(detail);
  return fileMenuOf(detail ? fileInfo(detail).view : null, detail?.inDrive !== false, {
    open: onOpen ?? (() => openFile({ ...file, detail })),
    photos: () => void actions.savePhotos(),
    download: () => void actions.download(file),
    sendCopy: () => void actions.share(),
    drive: actions.drive,
    share: actions.shareSheet,
  }).map((c) => ({ ...c, label: t(c.label) }));
}

/**
 * The system lifts just the held attachment on iOS. Elsewhere the file's own press opens the same actions. In a
 * conversation's message a hold is the message's (ADR 0310): it lifts the message with its album's actions, and a
 * file's own actions are on its screen.
 */
export function FileHold(props: HoldProps) {
  const inMessage = useHoldParts() !== null;
  if (inMessage) return <>{props.children(undefined)}</>;
  return HAS_SYSTEM_MENU ? <FileMenu {...props} /> : <FileList {...props} />;
}

function FileMenu({ children, ...held }: HoldProps) {
  const reader = useScreenReaderOn();
  const [touched, setTouched] = useState(false);
  const arm = useCallback(() => setTouched(true), []);
  const armed = reader || touched;
  const { after, closed } = useMenuClose();
  return (
    <SystemMenu
      nested
      actions={armed ? <FileMenuActions held={held} after={after} /> : null}
      onArm={armed ? undefined : arm}
      onClosed={closed}
    >
      {children(undefined)}
    </SystemMenu>
  );
}

function FileMenuActions({ held, after }: { held: HeldFile; after: (action: () => void) => void }) {
  const choices = useFileChoices(held).map((c) => ({
    ...c,
    icon: sfSymbolOf(c.icon) ?? undefined,
    onPress: () => after(c.onPress),
  }));
  return <SystemMenuActions groups={[choices.slice(0, 1), choices.slice(1)]} />;
}

function FileList({ children, ...held }: HoldProps) {
  const { t } = useTranslation();
  const choices = useFileChoices(held);
  const hold = () => {
    chooseAction(held.detail?.title || held.file.title, choices, t("mobile.common.cancel"));
  };
  return <>{children(hold)}</>;
}
