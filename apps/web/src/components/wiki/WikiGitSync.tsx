import type { WikiFolderState, WikiGitHost, WikiGitSync, WikiPageSummary } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { relativeTime } from "@agenteschat/client/lib/format";
import { type WikiFolder, wikiAccessLimited } from "@agenteschat/client/lib/wiki";
import {
  gitAccountName,
  mostUrgentSync,
  syncableFolders,
  syncedFolder,
  syncState,
  syncsSaid,
  useWikiGitAction,
  useWikiGitSetup,
  useWikiGitSyncs,
} from "@agenteschat/client/lib/wiki-git-sync";
import { accessIn, foldersIn, pathSaid } from "@agenteschat/client/lib/wiki-places";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Disclosure,
  EmptyState,
  Field,
  FormStack,
  Icon,
  Input,
  SearchSelect,
  Select,
  type SelectOption,
} from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppOnlyRepos } from "@/components/AppOnlyRepos";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { WikiLink } from "./WikiActions";
import { WikiGitCheck } from "./WikiGitCheck";
import { BranchSelect, FolderSelect, HostMark, SYNC_LOOK, WhenSelect } from "./WikiGitParts";

/**
 * The sync at the foot of the wiki's list: how it is in a word, where it goes and when it last ran, which opens its own
 * page. With none, the way to connect one.
 */
export function WikiGitSyncStatus({ on, onConnect }: { on: boolean; onConnect: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { data: syncs } = useWikiGitSyncs(org.id);
  if (!syncs) return null;
  const first = mostUrgentSync(syncs);
  if (!first)
    return (
      <Button variant="bare" className="wiki-tree__row" onClick={() => onConnect()}>
        <Icon name="gitPull" size={14} tone="faint" />
        <span className="wiki-tree__t">{t("wiki.gitSync.connectGit")}</span>
      </Button>
    );
  const state = syncState(first);
  const several = syncs.length > 1;
  const { icon, warn } = SYNC_LOOK[state];
  const about = several
    ? state === "failed" || state === "held"
      ? syncedFolder(t, first.folder)
      : t("wiki.gitSync.foldersConnected", { count: syncs.length })
    : first.lastError === "wiki.git_branch_missing"
      ? t("wiki.gitSync.branchIsGone", { branch: first.branch })
      : [first.repoPath, first.lastSyncedAt && relativeTime(t, i18n.language, first.lastSyncedAt)]
          .filter(Boolean)
          .join(" · ");
  return (
    <WikiLink to={{ at: "git" }} className="wiki-tree__row" data-on={on || undefined}>
      <Icon name={icon} size={14} tone={warn ? "warn" : "faint"} />
      <span className="wiki-tree__t">
        {syncsSaid(t, syncs, first)}
        <small>{about}</small>
      </span>
    </WikiLink>
  );
}

interface Connecting {
  /** The folder it starts on, when it was asked from one. */
  folder?: string;
  root: WikiFolder<WikiPageSummary>;
  folders: readonly WikiFolderState[];
}

/** Connecting the wiki, or a folder of it: where it goes, then what that would do, and only then a word to go. */
export function WikiGitConnect({
  folder,
  onClose,
  onDone,
  ...places
}: Connecting & { onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { data: syncs = [] } = useWikiGitSyncs(org.id);
  const action = useWikiGitAction(org.id);
  // The whole wiki goes unless it already does: then someone says which folder.
  const form = useWikiGitSetup(org.id, folder ?? (syncs.some((sync) => !sync.folder) ? undefined : ""));
  const [checking, setChecking] = useState(false);
  const host = form.account?.connector;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(checking ? "wiki.gitSync.planTitle" : "wiki.gitSync.title")}
      description={t(checking ? "wiki.gitSync.nothingYet" : "wiki.gitSync.description")}
    >
      {checking && host ? (
        <WikiGitCheck
          orgId={org.id}
          host={host as WikiGitHost}
          input={form.input}
          busy={action.isPending}
          back={{ label: t("common.back"), onBack: () => setChecking(false) }}
          go={{
            label: t("wiki.gitSync.connectWiki"),
            onGo: (shareLimited) =>
              action.mutate(
                { type: "connect", input: { ...form.input, shareLimited } },
                {
                  onSuccess: () => {
                    toast.show(t("wiki.gitSync.connected"), "success");
                    onDone();
                  },
                  onError: (error) => toast.show(errorText(t, error), "error"),
                },
              ),
          }}
        />
      ) : (
        <Setup
          orgId={org.id}
          form={form}
          from={<FromFolder form={form} syncs={syncs} {...places} />}
          cancel={onClose}
          next={() => setChecking(true)}
        />
      )}
    </Dialog>
  );
}

function Setup({
  orgId,
  form,
  from,
  cancel,
  next,
}: {
  orgId: string;
  form: ReturnType<typeof useWikiGitSetup>;
  from: ReactNode;
  cancel: () => void;
  next: () => void;
}) {
  const { t } = useTranslation();
  const [manual, setManual] = useState(false);
  if (form.connections.isPending)
    return (
      <DialogBody>
        <LoadingList count={3} avatar={false} />
      </DialogBody>
    );
  if (form.connections.isError)
    return (
      <DialogBody>
        <ErrorState error={form.connections.error} onRetry={() => void form.connections.refetch()} />
      </DialogBody>
    );
  if (!form.accounts.length)
    return (
      <DialogBody>
        <EmptyState
          icon="link"
          title={t("wiki.gitSync.noConnection")}
          actions={
            <Link
              className="ac-link"
              to="/org/$orgId/settings/$section"
              params={{ orgId, section: "connectors" }}
              onClick={cancel}
            >
              {t("settings.section.connectors")}
            </Link>
          }
        />
      </DialogBody>
    );
  const choose = !!form.repositories.length && !manual;
  const mark = <HostMark host={form.account?.connector as WikiGitHost} />;
  return (
    <>
      <DialogBody>
        <FormStack>
          {from}
          {form.accounts.length > 1 && (
            <Field label={t("wiki.gitSync.connection")}>
              <Select
                value={form.input.connectionId}
                placeholder={t("wiki.gitSync.chooseConnection")}
                onValueChange={(id) => {
                  form.selectAccount(id);
                  setManual(false);
                }}
                options={form.accounts.map((account) => ({ value: account.id, label: gitAccountName(account) }))}
              />
            </Field>
          )}
          <Field
            label={t("wiki.gitSync.repository")}
            labelAside={
              !choose &&
              form.repositories.length > 0 && (
                <Button
                  variant="link"
                  onClick={() => {
                    setManual(false);
                    form.setRepoPath("");
                  }}
                >
                  {t("wiki.gitSync.chooseFromList")}
                </Button>
              )
            }
            example={!choose && (form.listing.isFetching ? t("common.loading") : t("wiki.gitSync.repositoryExample"))}
            error={form.target.branches.isError && errorText(t, form.target.branches.error)}
          >
            {choose ? (
              <SearchSelect
                value={form.repoPath || undefined}
                onValueChange={form.setRepoPath}
                options={form.repositories.map((path) => ({ value: path, label: path, leading: mark }))}
                placeholder={t("wiki.gitSync.choose")}
                labels={{
                  search: t("repos.search"),
                  searchPlaceholder: t("repos.search"),
                  empty: t("repos.none"),
                  list: t("wiki.gitSync.repository"),
                }}
                footer={(close) => (
                  <Button
                    block
                    variant="ghost"
                    icon="edit"
                    onClick={() => {
                      close();
                      setManual(true);
                    }}
                  >
                    {t("wiki.gitSync.enterManually")}
                  </Button>
                )}
              />
            ) : (
              <Input
                autoCapitalize="none"
                spellCheck={false}
                disabled={!form.account}
                value={form.repoPath}
                onChange={(event) => {
                  setManual(true);
                  form.setRepoPath(event.target.value);
                }}
              />
            )}
          </Field>
          {form.account?.connector === "github" && <AppOnlyRepos />}
          {form.input.repoPath && !form.target.branches.isError && <Target form={form} />}
        </FormStack>
      </DialogBody>
      <DialogFooter>
        <Button onClick={cancel}>{t("common.cancel")}</Button>
        {/* The branch is read from the repository, out of sight under the advanced settings: the wait shows here. */}
        <Button variant="primary" disabled={!form.ready} loading={form.target.branches.isLoading} onClick={next}>
          {t("wiki.gitSync.seeChanges")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Which part of the wiki goes: all of it, or one folder with what is inside. */
function FromFolder({
  form,
  syncs,
  root,
  folders,
}: Omit<Connecting, "folder"> & { form: ReturnType<typeof useWikiGitSetup>; syncs: WikiGitSync[] }) {
  const { t } = useTranslation();
  const options = syncableFolders(
    foldersIn(root).map((folder) => folder.path),
    syncs,
  ).map(({ folder, repoPath }): SelectOption => {
    const limited = wikiAccessLimited(accessIn(folders, folder).access);
    return {
      value: `/${folder}`,
      label: folder ? pathSaid(folder) : syncedFolder(t, folder),
      leading: <Icon name={limited ? "lock" : folder ? "drive" : "book"} size={16} />,
      description: repoPath
        ? t("wiki.gitSync.goesTo", { repository: repoPath })
        : limited && t("wiki.gitSync.partSees"),
      disabled: !!repoPath,
    };
  });
  return (
    <Field label={t("wiki.gitSync.wikiFolder")}>
      <SearchSelect<string>
        value={form.folder === undefined ? undefined : `/${form.folder}`}
        onValueChange={(value) => form.setFolder(value.slice(1))}
        options={options}
        placeholder={t("wiki.gitSync.chooseFolder")}
        labels={{
          search: t("wiki.gitSync.searchWikiFolder"),
          searchPlaceholder: t("wiki.gitSync.searchWikiFolder"),
          list: t("wiki.gitSync.wikiFolder"),
        }}
      />
    </Field>
  );
}

/**
 * What works as it is, folded: the branch and the folder, picked from what the repository has, and how often the two
 * sides meet.
 */
function Target({ form }: { form: ReturnType<typeof useWikiGitSetup> }) {
  const { t } = useTranslation();
  const { target } = form;
  const { branch, branches } = target;
  return (
    <>
      {target.emptyRepository && <WillMake>{t("wiki.gitSync.repositoryIsEmpty", { branch })}</WillMake>}
      <Disclosure summary={t("connectorUse.advanced")}>
        <FormStack>
          <div className="wiki-git-pair">
            <Field label={t("wiki.gitSync.branch")}>
              <BranchSelect target={target} value={branch} />
            </Field>
            <Field label={t("wiki.gitSync.directory")}>
              <FolderSelect target={target} />
            </Field>
          </div>
          {target.newBranch && (
            <WillMake>
              {t("wiki.gitSync.branchIsNew", {
                repository: form.input.repoPath,
                branch,
                from: branches.data?.defaultBranch,
              })}
            </WillMake>
          )}
          <Field label={t("wiki.gitSync.how")}>
            <WhenSelect minutes={form.interval} onChange={form.setInterval} />
          </Field>
        </FormStack>
      </Disclosure>
    </>
  );
}

/** What the repository doesn't have yet and the first sync makes. */
const WillMake = ({ children }: { children: ReactNode }) => (
  <p className="wiki-git-new ac-iconline">
    <Icon name="plus" size={16} />
    <span>{children}</span>
  </p>
);
