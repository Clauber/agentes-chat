import { type Artifact, type DriveFolder, keys, useApi, useDriveArrange, useDriveFolders } from "@agenteschat/client";
import { folderAndInside, folderOutline, whoSees } from "@agenteschat/client/lib/drive";
import { errorText } from "@agenteschat/client/lib/errors";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { confirmAction, type HeaderMenuItem, PAGE_X, Pressable, Text, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { TOUCH } from "@/ui/rhythm";
import { useRowDirectory } from "../chat/row-data";
import { useFileActions, useZipDownload } from "../files/actions";
import { type FileRuns, fileMenuOf } from "../files/logic";
import { shareFile } from "../files/source";
import { useMeId, useOrgId, useTakesPicksAndZips } from "../shared/hooks";
import { pickOne, showActionSheet } from "../shared/PickerSheet";
import { PromptForm } from "../shared/PromptForm";
import { useSheet } from "../shared/SheetHost";
import { folderSteps } from "./logic";

const NO_FOLDERS: DriveFolder[] = [];
/** The top level, as a pick (a key can't be null). */
const TOP = "top";

/** A folder's own screen (`folder/[id]`): pushed over the tabs, so the system's back goes up the path. */
export const folderRoute = (id: string) => ({ pathname: "/folder/[id]", params: { id } }) as const;
export const openFolder = (id: string) => router.push(folderRoute(id));

/**
 * A step of the path: back to that folder's screen when it is in the stack, else to it; the top level is the Drive tab
 * (`/drive`), under every folder pushed over it.
 */
export const backToFolder = (id: string | null) => router.dismissTo(id ? folderRoute(id) : { pathname: "/drive" });

/**
 * The phone's Drive arranging, as the web's: make and rename folders, move files and folders (a picker of the
 * folders as a tree), delete a folder with what's inside, rename a file. Needs the screen's `SheetHostProvider`.
 */
export function useFolderActions() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const toast = useToast();
  const api = useApi();
  const qc = useQueryClient();
  const folders = useDriveFolders(orgId);
  const arrange = useDriveArrange(orgId);
  const files = useFileActions(undefined);
  const zip = useZipDownload();
  const zips = useTakesPicksAndZips();
  const dir = useRowDirectory();
  const me = useMeId() ?? "";
  const all = folders.data ?? NO_FOLDERS;
  const failed = (e: unknown) => toast({ title: errorText(t, e), icon: "x" });

  const askName = (title: string, initial: string, submitLabel: string, save: (name: string) => Promise<unknown>) =>
    sheet.open(
      <PromptForm
        title={title}
        placeholder={t("drive.name")}
        submitLabel={submitLabel}
        initial={initial}
        onSubmit={async (name) => {
          try {
            await save(name);
            sheet.close();
          } catch (e) {
            failed(e);
          }
        }}
      />,
    );

  /** Where to: the top level, then every folder as a tree (a guide line per level), but the ones being moved. */
  const pickPlace = async (count: number, from: string | null, movingFolder?: string) => {
    const blocked = movingFolder ? folderAndInside(all, movingFolder) : new Set<string>();
    const key = await pickOne({
      title: t("drive.moveTitle", { count }),
      value: from ?? TOP,
      options: [
        { key: TOP, label: t("drive.title"), leading: { kind: "icon", name: "drive" } },
        ...folderOutline(all)
          .filter(({ folder }) => !blocked.has(folder.id))
          .map(({ folder, depth }) => ({
            key: folder.id,
            label: folder.name,
            depth: depth + 1,
            leading: { kind: "icon" as const, name: "drive" as const },
          })),
      ],
    });
    return key === null ? undefined : key === TOP ? null : key;
  };

  const nameOf = (id: string | null) => (id ? (all.find((f) => f.id === id)?.name ?? "") : t("drive.title"));

  const moveFile = async (a: Artifact) => {
    const to = await pickPlace(1, a.folderId ?? null);
    if (to === undefined || to === (a.folderId ?? null)) return;
    try {
      await arrange.move.mutateAsync({ ids: [a.id], folderId: to });
      toast({ title: t("drive.moved", { count: 1, name: nameOf(to) }), icon: "check" });
    } catch (e) {
      failed(e);
    }
  };

  const moveFolder = async (f: DriveFolder) => {
    const to = await pickPlace(1, f.parentId, f.id);
    if (to === undefined || to === f.parentId) return;
    try {
      await arrange.updateFolder.mutateAsync({ id: f.id, parentId: to });
      toast({ title: t("drive.moved", { count: 1, name: nameOf(to) }), icon: "check" });
    } catch (e) {
      failed(e);
    }
  };

  const deleteFolder = async (f: DriveFolder, onDeleted?: () => void) => {
    try {
      const r = await arrange.deleteFolder.mutateAsync(f.id);
      toast({
        title:
          r.kept > 0
            ? t("drive.folderDeletedKept", { count: r.kept })
            : r.trashed > 0
              ? t("drive.folderDeleted", { count: r.trashed })
              : t("drive.folderDeletedEmpty"),
        icon: "check",
      });
      onDeleted?.();
    } catch (e) {
      failed(e);
    }
  };

  const deleteFile = async (a: Artifact, onDeleted?: () => void) => {
    try {
      await api.artifacts.remove(orgId, a.id);
      void qc.invalidateQueries({ queryKey: keys.artifacts(orgId) });
      toast({
        title: t("artifacts.deleted"),
        icon: "check",
        action: {
          label: t("channelCategories.undo"),
          onPress: () =>
            void api.artifacts
              .restore(orgId, a.id)
              .then(() => qc.invalidateQueries({ queryKey: keys.artifacts(orgId) }), failed),
        },
      });
      onDeleted?.();
    } catch (e) {
      failed(e);
    }
  };

  /** Enviar cópia: the system's share sheet with the file (save to Files, other apps), as the file screen's. */
  const sendCopy = async (a: Artifact) => {
    try {
      await shareFile(api, orgId, await api.artifacts.get(orgId, a.id, a.version));
    } catch {
      toast({ title: t("mobile.files.shareFailed"), icon: "x" });
    }
  };

  const renameFile = (a: Artifact) =>
    askName(t("drive.renameFile"), a.title, t("drive.rename"), (title) =>
      arrange.rename.mutateAsync({ id: a.id, title }),
    );

  /** What changes a file, by who may: a new name, another folder, the trash (`onDeleted`, once it is there). */
  const fileRuns = (a: Artifact, may: boolean, onDeleted?: () => void): FileRuns => ({
    ...(may ? { rename: () => renameFile(a), move: () => void moveFile(a) } : {}),
    ...(a.canDelete
      ? {
          delete: () =>
            confirmAction({
              title: t("artifacts.deleteTitle", { title: a.title }),
              text: t("artifacts.deleteBody"),
              action: t("artifacts.deleteConfirm"),
              onConfirm: () => void deleteFile(a, onDeleted),
            }),
        }
      : {}),
  });

  /** A folder and all inside it, as one zip: for whoever sees it, where the server makes one. */
  const folderDownload = (f: DriveFolder): HeaderMenuItem[] =>
    zips
      ? [
          {
            label: t("artifacts.download"),
            icon: "download",
            sf: "arrow.down.to.line",
            section: "folder",
            disabled: zip.busy,
            onPress: () => void zip.download(() => api.artifacts.zip(orgId, { folders: [f.id] })),
          },
        ]
      : [];

  /** What changes a folder, for who adds to the Drive (`onDeleted`, once it is gone). */
  const folderArrange = (f: DriveFolder, onDeleted?: () => void): HeaderMenuItem[] => [
    {
      label: t("drive.rename"),
      icon: "pen",
      sf: "pencil",
      section: "change",
      onPress: () =>
        askName(t("drive.renameFolder"), f.name, t("drive.rename"), (name) =>
          arrange.updateFolder.mutateAsync({ id: f.id, name }),
        ),
    },
    {
      label: t("drive.moveToMenu"),
      icon: "drive",
      sf: "folder",
      section: "change",
      onPress: () => void moveFolder(f),
    },
    {
      label: t("drive.deleteFolder"),
      icon: "trash",
      sf: "trash",
      section: "change",
      destructive: true,
      onPress: () =>
        confirmAction({
          title: t("drive.deleteFolderTitle", { name: f.name }),
          text: t("drive.deleteFolderBody"),
          action: t("drive.deleteFolder"),
          onConfirm: () => void deleteFolder(f, onDeleted),
        }),
    },
  ];

  return {
    folders: all,
    loaded: folders.isSuccess,
    refetch: folders.refetch,
    newFolder: (parentId: string | null) =>
      askName(t("drive.newFolder"), "", t("drive.create"), (name) =>
        arrange.createFolder.mutateAsync({ name, parentId }),
      ),
    folderDownload,
    folderArrange,
    /** A folder's own menu, at the finger that holds it. `may`: who adds to the Drive arranges it. */
    folderMenu: (f: DriveFolder, may: boolean) =>
      showActionSheet(f.name, [
        { label: t("drive.openFolder"), icon: "drive", onPress: () => openFolder(f.id) },
        ...folderDownload(f),
        ...(may ? folderArrange(f).map((c, i) => ({ ...c, starts: i === 0 })) : []),
      ]),
    fileRuns,
    /** A file's own menu, at the finger that holds it: what sharing it would change says who sees it now. */
    fileMenu: (a: Artifact, open: () => void, may: boolean) =>
      showActionSheet(
        a.title,
        fileMenuOf("other", a.inDrive !== false, {
          open,
          download: () => void files.download(a),
          sendCopy: () => void sendCopy(a),
          share: () => router.push({ pathname: "/file-share", params: { id: a.id } }),
          ...fileRuns(a, may),
        }).map((c, i, all) => ({
          ...c,
          label: t(c.label),
          sub: c.key === "share" ? (whoSees(t, a, dir.nameOf, me) ?? undefined) : undefined,
          starts: i > 0 && all[i - 1]?.section !== c.section,
        })),
      ),
  };
}

/** "Drive / Reports" by a folder's title ("2026"): the folders above it, each going back there (`folderSteps`). */
export function FolderPath({ trail }: { trail: readonly DriveFolder[] }) {
  const { t } = useTranslation();
  const steps = folderSteps(trail, t("drive.title"));
  if (steps.length === 0) return null;
  return (
    <View style={styles.path} accessibilityRole="toolbar" accessibilityLabel={t("drive.path")}>
      {steps.map((s, i) => (
        <Pressable key={s.id ?? TOP} accessibilityRole="link" style={styles.crumb} onPress={() => backToFolder(s.id)}>
          <Text variant="footnote" tone="muted" accessibilityLabel={s.name}>
            {i > 0 ? (
              <Text variant="footnote" tone="faint">
                {"  /  "}
              </Text>
            ) : null}
            {s.name}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  path: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: PAGE_X },
  // A line of small words, as tall as a finger needs.
  crumb: { minHeight: TOUCH, justifyContent: "center" },
});
