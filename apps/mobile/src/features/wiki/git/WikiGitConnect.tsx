import { useWikiFolders, useWikiTree, type WikiGitHost } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { wikiAccessLimited } from "@agenteschat/client/lib/wiki";
import {
  gitAccountName,
  repositoryFolder,
  syncableFolders,
  syncedFolder,
  useWikiGitSetup,
} from "@agenteschat/client/lib/wiki-git-sync";
import { accessIn, foldersIn, wikiPlaces } from "@agenteschat/client/lib/wiki-places";
import { useTranslation } from "react-i18next";
import { Button, EmptyState, GroupedFooter, GroupedList, GroupedRow, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { AppOnlyRepos } from "../../connectors/AppOnlyRepos";
import { Folded, Gap, ReadOnlyNote, SettingsPage } from "../../settings/parts";
import { LoadFailed } from "../../shared/FirstUse";
import { useOrgId } from "../../shared/hooks";
import { pickOne } from "../../shared/PickerSheet";
import { goBack } from "../../shared/parts";
import { SheetHostProvider, useSheet } from "../../shared/SheetHost";
import { pathSaid } from "../logic";
import { PlanTray } from "./PlanTray";
import { HostLogo, NewName, PLUS, useHowOften, useSyncPlaces } from "./parts";
import { useWikiGitHere } from "./useWikiGitHere";

/** What isn't one of the repositories listed. */
const TYPED = "/typed";

/**
 * Connecting the wiki, or a folder of it, to a repository: where it goes, each picked from what there is, then what that
 * would do, and only then a word to go. `folder`: the one it was asked from.
 */
export function WikiGitConnectScreen({ folder }: { folder?: string }) {
  const { t } = useTranslation();
  const { manages, syncs } = useWikiGitHere();
  const title = t("wiki.gitSync.title");
  return (
    <SheetHostProvider>
      {!manages ? (
        <SettingsPage title={title}>
          <ReadOnlyNote />
        </SettingsPage>
      ) : syncs.data ? (
        <Connect at={folder} syncs={syncs.data} />
      ) : (
        <SettingsPage title={title}>
          {syncs.isError ? (
            <LoadFailed error={syncs.error} onRetry={() => void syncs.refetch()} />
          ) : (
            <SkeletonList rows={4} />
          )}
        </SettingsPage>
      )}
    </SheetHostProvider>
  );
}

function Connect({
  at,
  syncs,
}: {
  at: string | undefined;
  syncs: NonNullable<ReturnType<typeof useWikiGitHere>["syncs"]["data"]>;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const often = useHowOften();
  const tree = useWikiTree(orgId);
  const states = useWikiFolders(orgId);
  // The whole wiki goes unless it already does: then someone says which folder.
  const form = useWikiGitSetup(orgId, at ?? (syncs.some((sync) => !sync.folder) ? undefined : ""));
  const { account, accounts, connections, listing, repositories, repoPath, target } = form;
  const { branch, branches } = target;
  const places = useSyncPlaces(target);
  const host = account?.connector as WikiGitHost | undefined;
  const title = t("wiki.gitSync.title");

  if (!connections.data)
    return (
      <SettingsPage title={title}>
        {connections.isError ? (
          <LoadFailed error={connections.error} onRetry={() => void connections.refetch()} />
        ) : (
          <SkeletonList rows={4} />
        )}
      </SettingsPage>
    );
  if (!accounts.length)
    return (
      <SettingsPage title={title}>
        <EmptyState
          size="page"
          icon="link"
          title={t("wiki.gitSync.noConnection")}
          action={
            <Button
              variant="primary"
              label={t("settings.section.connectors")}
              onPress={() => router.push("/connectors/store")}
            />
          }
        />
      </SettingsPage>
    );

  const chooseFolder = async () => {
    const made = states.data ?? [];
    const folders = foldersIn(wikiPlaces(tree.data ?? [], made)).map(({ path }) => path);
    const key = await pickOne({
      title: t("wiki.gitSync.wikiFolder"),
      ...(form.folder === undefined ? {} : { value: `/${form.folder}` }),
      options: syncableFolders(folders, syncs).map(({ folder, repoPath: taken }) => {
        const limited = wikiAccessLimited(accessIn(made, folder).access);
        return {
          key: `/${folder}`,
          label: folder ? pathSaid(folder) : syncedFolder(t, folder),
          leading: { kind: "icon" as const, name: limited ? "lock" : folder ? "drive" : "book" } as const,
          sub: taken
            ? t("wiki.gitSync.goesTo", { repository: taken })
            : limited
              ? t("wiki.gitSync.partSees")
              : undefined,
          disabled: !!taken,
        };
      }),
    });
    if (key !== null) form.setFolder(key.slice(1));
  };
  const chooseAccount = async () => {
    const key = await pickOne({
      title: t("wiki.gitSync.connection"),
      value: form.input.connectionId,
      options: accounts.map((one) => ({ key: one.id, label: gitAccountName(one) })),
    });
    if (key && key !== form.input.connectionId) form.selectAccount(key);
  };
  const typeRepository = () =>
    sheet.open(
      <NewName
        title={t("wiki.gitSync.enterManually")}
        intro={t("wiki.gitSync.repositoryExample")}
        wrong={t("wiki.gitSync.invalidRepository")}
        read={(typed) => (host === "git" || typed.includes("/") ? typed.trim() : undefined)}
        onName={form.setRepoPath}
      />,
    );
  const chooseRepository = async () => {
    // A Git server by its address lists none, and a host that didn't answer has none to show.
    if (!repositories.length) return typeRepository();
    const key = await pickOne({
      title: t("wiki.gitSync.repository"),
      search: true,
      acts: true,
      value: repoPath,
      options: [
        ...repositories.map((path) => ({ key: path, label: path })),
        { key: TYPED, label: t("wiki.gitSync.enterManually"), leading: PLUS, section: "" },
      ],
    });
    if (key === TYPED) typeRepository();
    else if (key !== null) form.setRepoPath(key);
  };
  const listed = branches.isSuccess;
  const reading = branches.isFetching ? t("common.loading") : undefined;
  return (
    <SettingsPage
      title={title}
      subtitle={t("wiki.gitSync.description")}
      bottom={
        <Button
          wide
          variant="primary"
          disabled={!form.ready}
          loading={branches.isLoading}
          label={t("wiki.gitSync.seeChanges")}
          onPress={() =>
            sheet.open(
              <PlanTray
                input={form.input}
                title={t("wiki.gitSync.planTitle")}
                go={t("wiki.gitSync.connectWiki")}
                done={t("wiki.gitSync.connected")}
                onDone={goBack}
              />,
            )
          }
        />
      }
    >
      <Gap />
      <GroupedList>
        <GroupedRow
          label={t("wiki.gitSync.wikiFolder")}
          value={
            form.folder === undefined
              ? t("wiki.gitSync.chooseFolder")
              : form.folder
                ? pathSaid(form.folder)
                : syncedFolder(t, "")
          }
          menu
          disabled={!tree.data || !states.data}
          onPress={() => void chooseFolder()}
        />
        {accounts.length > 1 ? (
          <GroupedRow
            label={t("wiki.gitSync.connection")}
            value={account ? gitAccountName(account) : t("wiki.gitSync.chooseConnection")}
            menu
            onPress={() => void chooseAccount()}
          />
        ) : null}
        <GroupedRow
          label={t("wiki.gitSync.repository")}
          value={repoPath || (listing.isFetching ? t("common.loading") : t("wiki.gitSync.choose"))}
          {...(repoPath && host ? { valueLeading: <HostLogo host={host} /> } : {})}
          menu
          disabled={!account || (listing.isFetching && !repositories.length)}
          onPress={() => void chooseRepository()}
        />
      </GroupedList>
      {host === "github" ? <AppOnlyRepos /> : null}
      {branches.isError ? <GroupedFooter>{errorText(t, branches.error)}</GroupedFooter> : null}
      {repoPath && !branches.isError ? (
        <>
          {listed && target.emptyRepository ? (
            <GroupedFooter>{t("wiki.gitSync.repositoryIsEmpty", { branch })}</GroupedFooter>
          ) : null}
          <Folded label={t("connectorUse.advanced")}>
            <Gap />
            <GroupedList>
              <GroupedRow
                label={t("wiki.gitSync.branch")}
                value={listed ? branch : (reading ?? "")}
                menu
                disabled={!listed}
                onPress={() => places.chooseBranch(branch, target.setBranch)}
              />
              <GroupedRow
                label={t("wiki.gitSync.directory")}
                value={listed ? repositoryFolder(t, target.folder) : (reading ?? "")}
                menu
                disabled={!listed}
                onPress={() => places.chooseFolder(target.folder, target.setFolder)}
              />
            </GroupedList>
            {listed && target.newBranch ? (
              <GroupedFooter>
                {t("wiki.gitSync.branchIsNew", { repository: repoPath, branch, from: branches.data?.defaultBranch })}
              </GroupedFooter>
            ) : null}
            <Gap />
            <GroupedList>
              <GroupedRow
                label={t("wiki.gitSync.how")}
                labelLines={0}
                value={often.said(form.interval)}
                menu
                onPress={() => void often.choose(form.interval, form.setInterval)}
              />
            </GroupedList>
          </Folded>
        </>
      ) : null}
    </SettingsPage>
  );
}
