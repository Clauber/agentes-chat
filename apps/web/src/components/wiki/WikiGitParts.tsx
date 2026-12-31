import type { WikiGitHost } from "@agenteschat/client";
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
import { Avatar, Icon, type IconName, SearchSelect, Select, type SelectOption } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ConnectorIcon } from "@/components/ConnectorIcon";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { AuthorAvatar } from "./WikiReader";
import "./wiki-git-sync.css";

/** Each state's icon, and whether it waits for someone. */
export const SYNC_LOOK: Record<WikiGitState, { icon: IconName; warn?: true }> = {
  running: { icon: "refresh" },
  failed: { icon: "alert", warn: true },
  choose: { icon: "alert", warn: true },
  held: { icon: "lock", warn: true },
  manual: { icon: "pause" },
  pending: { icon: "gitPull" },
  ok: { icon: "check" },
};

/** The host's own mark, in a line of words. A Git server by its address has none. */
export function HostMark({ host }: { host: WikiGitHost }) {
  const catalog = useCatalog();
  const def = catalog.data?.connectors.find((c) => c.id === host);
  return def?.iconUrl && host !== "git" ? (
    <ConnectorIcon def={def} label={def.label} size="line" />
  ) : (
    <Icon name="gitPull" size={16} />
  );
}

/** Who a change is from: someone here, or the name its commit carries. */
export function SomeoneFace({ by, size = "sm" }: { by: SyncSomeone; size?: "xs" | "sm" }) {
  return by.type === "git" ? <Avatar size={size} name={by.name} /> : <AuthorAvatar a={by} size={size} />;
}

export function useSomeoneName() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  return (by: SyncSomeone) => {
    if (by.type === "git") return by.name;
    const agent = by.type === "agent";
    // Someone who left.
    return (
      (agent ? dir.agentById : dir.memberById).get(by.id)?.name ??
      t(agent ? "channel.unknownAgent" : "channel.unknownPerson")
    );
  };
}

type Pick = { target: SyncTarget; size?: "sm"; label?: string };

/** The branches the repository has, its default one first. A name it doesn't have is offered as something to create. */
export function BranchSelect({ target, value, size, label }: Pick & { value: string | undefined }) {
  const { t } = useTranslation();
  const { known, branches } = target;
  const listed = branches.isSuccess;
  const shown = listed || target.connected ? value : undefined;
  const option = (name: string): SelectOption => ({ value: name, label: name });
  const options = known.map((name, i) => ({
    ...option(name),
    group: known.length > 1 ? t(i ? "wiki.gitSync.otherBranches" : "wiki.gitSync.defaultBranch") : undefined,
  }));
  const taken = value ? [...known, value] : known;
  return (
    <SearchSelect
      size={size}
      className={size && "wiki-git-control"}
      aria-label={label}
      disabled={!listed}
      value={shown}
      onValueChange={target.setBranch}
      options={!shown || known.includes(shown) ? options : [...options, option(shown)]}
      create={(typed) => {
        const name = branchToCreate(typed, taken);
        return name
          ? {
              value: name,
              label: t("wiki.gitSync.createBranch", { branch: name }),
              leading: <Icon name="plus" size={16} />,
            }
          : undefined;
      }}
      placeholder={branches.isFetching ? t("common.loading") : t("wiki.gitSync.chooseBranch")}
      labels={{
        search: t("wiki.gitSync.searchBranch"),
        searchPlaceholder: t("wiki.gitSync.searchBranch"),
        list: t("wiki.gitSync.branch"),
      }}
    />
  );
}

/** The branch's folders, each with the files that would come in. */
export function FolderSelect({ target, size, label }: Pick) {
  const { t, i18n } = useTranslation();
  const { folder, folders, branches } = target;
  const options = syncFolders(folders.data, folder).map((item): SelectOption => {
    const { note, tooMany } = syncFolderNote(t, i18n.language, item);
    // Until the list is here nobody knows whether the folder is new.
    const description = folders.isSuccess ? note : undefined;
    return { value: item.path, label: repositoryFolder(t, item.path), description, disabled: tooMany };
  });
  return (
    <SearchSelect
      size={size}
      className={size && "wiki-git-control"}
      aria-label={label}
      disabled={!branches.isSuccess}
      value={branches.isSuccess || target.connected ? folder : undefined}
      onValueChange={target.setFolder}
      options={options}
      create={(typed) => {
        const path = folderToCreate(
          typed,
          options.map((option) => option.value),
        );
        return path
          ? {
              value: path,
              label: t("wiki.gitSync.createFolder", { folder: path }),
              description: t("wiki.gitSync.folderNew"),
              leading: <Icon name="plus" size={16} />,
            }
          : undefined;
      }}
      placeholder={branches.isFetching ? t("common.loading") : t("wiki.gitSync.chooseFolder")}
      labels={{
        search: t("wiki.gitSync.searchFolder"),
        searchPlaceholder: t("wiki.gitSync.searchFolder"),
        list: t("wiki.gitSync.directory"),
      }}
    />
  );
}

/** How often it runs by itself, or only when someone asks (0). */
export function WhenSelect({
  minutes,
  onChange,
  size,
  label,
  disabled,
}: {
  minutes: number;
  onChange: (minutes: number) => void;
  size?: "sm";
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Select
      size={size}
      className={size && "wiki-git-control"}
      aria-label={label}
      disabled={disabled}
      value={String(minutes)}
      onValueChange={(n) => onChange(Number(n))}
      options={[...syncIntervals, 0].map((count) => ({ value: String(count), label: howOften(t, count) }))}
    />
  );
}
