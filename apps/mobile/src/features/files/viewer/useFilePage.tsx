import type { ArtifactDetail } from "@agenteschat/client";
import { whoSees } from "@agenteschat/client/lib/drive";
import { can } from "@agenteschat/client/lib/permissions";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { type HeaderAction, type HeaderMenuItem, Icon, PageChip } from "@/ui";
import { sfSymbolOf } from "@/ui/icons.sf";
import { goBack } from "@/ui/navigation";
import { useLastChange } from "../../drive/file-says";
import { useFolderActions } from "../../drive/folders";
import { moreAction } from "../../settings/parts";
import { Face } from "../../shared/Face";
import { useDirectory, useMeId } from "../../shared/hooks";
import { useCopyText } from "../../shared/parts";
import { useFileActions } from "../actions";
import { wrappingName } from "../file-row";
import { type FileActionKey, fileFacts, fileInfo, fileMenuOf } from "../logic";

/** What stands before a chip's words: a face, a mark. */
const FACE = 22;
const MARK = 18;

const NOTHING: HeaderMenuItem[] = [];

export interface FilePage {
  title: string;
  /** What one must know of it: who changed it last, who sees a private one, what it is. */
  chips: ReactNode;
  actions: HeaderAction[];
}

/**
 * What the page of every file has, whatever is in it (ADR 0339): its name as the page's title, its facts under it, and
 * two buttons, a copy to send and the rest of its menu (`fileMenuOf`). `text`: its words, once they are here to be
 * copied. `menu`: what this kind of file has of its own, first in the menu.
 */
export function useFilePage(
  detail: ArtifactDetail,
  { text, menu = NOTHING }: { text?: string | undefined; menu?: HeaderMenuItem[] } = {},
): [FilePage, ReturnType<typeof useFileActions>] {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory();
  const me = useMeId() ?? "";
  const copyText = useCopyText();
  const lastChange = useLastChange();
  const file = useFileActions(detail);
  const arrange = useFolderActions();
  const { content, shownVersion } = detail;
  const { view, type } = useMemo(() => fileInfo(detail), [detail]);
  const title = content.kind === "file" ? wrappingName(detail.title) : detail.title;
  /** Null for one the whole workspace sees. */
  const whose = whoSees(t, detail, dir.nameOf, me);
  const facts =
    content.kind === "file"
      ? fileFacts(content.name || detail.title, content.size, i18n.language)
      : t(`mobile.files.type.${type}`);

  const says: Partial<Record<FileActionKey, string | null>> = { share: whose, download: facts };
  const items = fileMenuOf(view, detail.inDrive !== false, {
    copyText: text === undefined ? undefined : () => copyText(text, t("contextMenu.textCopied")),
    download: () => void file.download(),
    drive: file.drive,
    share: file.shareSheet,
    ...arrange.fileRuns(detail, can(org, "upload_files"), goBack),
  }).map(({ key, label, ...item }) => ({
    ...item,
    label: t(label),
    sf: sfSymbolOf(item.icon) ?? "doc",
    sub: says[key] ?? undefined,
  }));
  const busy = file.busy !== null;
  const more = moreAction(title, [...menu, ...items], {
    label: t("mobile.files.more"),
    cancel: t("mobile.common.cancel"),
  });
  return [
    {
      title,
      chips: (
        <>
          {shownVersion < detail.version ? (
            <PageChip
              label={t("live.shell.versions.number", { version: shownVersion })}
              leading={(color) => <Icon name="clock" size={MARK} color={color} />}
            />
          ) : (
            <PageChip label={lastChange(detail)} leading={<Face who={detail.updatedBy} size={FACE} live={false} />} />
          )}
          {whose ? (
            <PageChip
              label={whose}
              said={`${whose}, ${t("share.button")}`}
              leading={(color) => <Icon name="lock" size={MARK} color={color} />}
              onPress={file.shareSheet}
            />
          ) : null}
          <PageChip label={facts} />
        </>
      ),
      actions: [
        {
          icon: "share",
          sf: "square.and.arrow.up",
          label: t("mobile.files.sendCopy"),
          disabled: busy,
          onPress: () => void file.share(),
        },
        ...(more ? [{ ...more, disabled: busy }] : []),
      ],
    },
    file,
  ];
}
