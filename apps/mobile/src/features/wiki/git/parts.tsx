import { useCatalog } from "@agenteschat/client";
import {
  branchToCreate,
  folderToCreate,
  howOften,
  repositoryFolder,
  type SyncSomeone,
  type SyncTarget,
  syncFolderNote,
  syncFolders,
  syncIntervals,
  type WikiGitState,
} from "@agenteschat/client/lib/wiki-git-sync";
import { useTranslation } from "react-i18next";
import { Icon, type IconName, PersonAvatar, ROW_ICON, useToast } from "@/ui";
import { ConnectorIcon } from "../../connectors/ConnectorIcon";
import { Face } from "../../shared/Face";
import { useColors, useDirectory } from "../../shared/hooks";
import { type PickOption, pickOne } from "../../shared/PickerSheet";
import { PromptForm } from "../../shared/PromptForm";
import { useSheet } from "../../shared/SheetHost";

/** Each state's icon, and whether it waits for someone. */
export const SYNC_LOOK: Record<WikiGitState, { icon: IconName; warn?: true }> = {
  running: { icon: "gitPull" },
  failed: { icon: "alert", warn: true },
  choose: { icon: "alert", warn: true },
  held: { icon: "lock", warn: true },
  manual: { icon: "pause" },
  pending: { icon: "gitPull" },
  ok: { icon: "check" },
};

/** The host's own mark, where a row's line icon stands. A Git server by its address has none. */
export function HostLogo({ host }: { host: string | undefined }) {
  const c = useColors();
  const def = useCatalog().data?.connectors.find((d) => d.id === host);
  return def?.iconUrl && host !== "git" ? (
    <ConnectorIcon def={def} label={def.label} size="row" />
  ) : (
    <Icon name="gitPull" size={ROW_ICON} color={c.ink} />
  );
}

/** Who a change is from: someone here, or the name its commit carries. */
export const SomeoneFace = ({ by, size }: { by: SyncSomeone; size: number }) =>
  by.type === "git" ? <PersonAvatar name={by.name} size={size} /> : <Face who={by} size={size} live={false} />;

export function useSomeoneName() {
  const { t } = useTranslation();
  const dir = useDirectory();
  return (by: SyncSomeone) =>
    by.type === "git"
      ? by.name
      : dir.nameOf(by) || t(by.type === "agent" ? "channel.unknownAgent" : "channel.unknownPerson");
}

/** How often it runs by itself, or only when someone asks (0). */
export function useHowOften() {
  const { t } = useTranslation();
  const said = (minutes: number) => howOften(t, minutes);
  const choose = async (minutes: number, set: (minutes: number) => void) => {
    const key = await pickOne({
      title: t("wiki.gitSync.how"),
      value: String(minutes),
      options: [...syncIntervals, 0].map((n) => ({ key: String(n), label: said(n) })),
    });
    if (key !== null && Number(key) !== minutes) set(Number(key));
  };
  return { said, choose };
}

/** What isn't in the list: neither a branch nor a folder begins with a slash. */
const NEW = "/new";
export const PLUS = { kind: "icon", name: "plus" } as const;

/** The branch and the folder, picked from what the repository has. One it doesn't have yet is named in a tray. */
export function useSyncPlaces({ known, folders, folder }: SyncTarget) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const listed = syncFolders(folders.data, folder);
  const pick = async (
    { title, value, options }: { title: string; value: string; options: PickOption[] },
    create: Omit<Parameters<typeof NewName>[0], "onName">,
    set: (name: string) => void,
  ) => {
    const key = await pickOne({
      title,
      value,
      acts: true,
      options: [...options, { key: NEW, label: create.title, leading: PLUS, section: "" }],
    });
    if (key === NEW) sheet.open(<NewName {...create} onName={set} />);
    else if (key !== null) set(key);
  };
  return {
    chooseBranch: (value: string, set: (branch: string) => void) =>
      void pick(
        {
          title: t("wiki.gitSync.branch"),
          value,
          options: known.map((name, i) => ({
            key: name,
            label: name,
            ...(known.length > 1
              ? { section: t(i ? "wiki.gitSync.otherBranches" : "wiki.gitSync.defaultBranch") }
              : {}),
          })),
        },
        {
          title: t("wiki.gitSync.newBranch"),
          wrong: t("wiki.gitSync.branchError"),
          read: (typed) => sameName(typed, known) ?? branchToCreate(typed, known),
        },
        set,
      ),
    chooseFolder: (value: string, set: (folder: string) => void) => {
      const paths = listed.map((item) => item.path);
      void pick(
        {
          title: t("wiki.gitSync.directory"),
          value,
          options: listed.map((item) => {
            const { note, tooMany } = syncFolderNote(t, i18n.language, item);
            return {
              key: item.path,
              label: repositoryFolder(t, item.path),
              sub: folders.isSuccess ? note : undefined,
              disabled: tooMany,
            };
          }),
        },
        {
          title: t("wiki.gitSync.newFolder"),
          wrong: t("wiki.gitSync.folderError"),
          read: (typed) => sameName(typed, paths) ?? folderToCreate(typed, paths),
        },
        set,
      );
    },
  };
}

const sameName = (typed: string, known: readonly string[]) =>
  known.find((name) => name.toLowerCase() === typed.trim().toLowerCase());

/** A name typed by hand. One Git refuses stays in the field, and what is wrong with it is said. */
export function NewName({
  title,
  intro,
  wrong,
  read,
  onName,
}: {
  title: string;
  intro?: string;
  wrong: string;
  /** The name as it goes, or nothing when it can't. */
  read: (typed: string) => string | undefined;
  onName: (name: string) => void;
}) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const toast = useToast();
  return (
    <PromptForm
      title={title}
      {...(intro ? { intro } : {})}
      placeholder={title}
      submitLabel={t("common.continue")}
      onSubmit={(typed) => {
        const name = read(typed);
        if (name === undefined) {
          toast({ title: wrong, icon: "info" });
          return false;
        }
        sheet.close(() => onName(name));
      }}
    />
  );
}
