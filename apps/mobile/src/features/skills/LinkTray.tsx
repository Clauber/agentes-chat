import { useGitHubRepos } from "@agenteschat/client";
import { githubRepoLink, githubSkillLink, searchRepos } from "@agenteschat/client/lib/skills";
import * as Clipboard from "expo-clipboard";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TextInputInstance } from "react-native";
import {
  Button,
  focusField,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  SearchField,
  SheetFoot,
  SheetTitle,
  Text,
} from "@/ui";
import { router } from "@/ui/navigation";
import { Note } from "../ai/parts";
import { AppOnlyRepos } from "../connectors/AppOnlyRepos";
import { useOrgId } from "../shared/hooks";
import { useKeptText } from "../shared/kept-text";
import { errorHaptic, Loaded } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { installHref } from "./install";
import { useSkillScopes } from "./WhoseRow";

/** The link typed and not yet read by its page: opened again, the tray still has it, to put right. */
export const KEPT_LINK = "skill-link";
/** As long as a link the server reads may be. */
const LONGEST = 500;
/** As many of the connected GitHub's repositories as are listed: a name typed finds the rest. */
const REPOS = 30;

/**
 * Where a skill comes from on GitHub: a link pasted or typed, or one of the repositories the workspace's GitHub
 * reaches, which the same field finds by name. Its page then says what it holds, to install. A link on the clipboard
 * goes there at once.
 *
 * `replaces`: that page takes the place of the one this was opened from.
 */
export function LinkTray({ replaces = false }: { replaces?: boolean }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const { admin } = useSkillScopes();
  const input = useRef<TextInputInstance | null>(null);
  const { text, write, forget } = useKeptText(KEPT_LINK);
  // What was pasted, or typed and sent, is no link.
  const [refused, setRefused] = useState(false);
  // Which repositories there are is who manages agents' to see (the server says so too).
  const repos = useGitHubRepos(orgId, admin).data;
  const connected = repos?.connected === true;
  const typed = text.trim();
  const found = connected ? searchRepos(repos, typed).flatMap((a) => a.repositories) : [];
  const [only, ...others] = found;
  const link = githubSkillLink(typed) ?? (typed && only && others.length === 0 ? githubRepoLink(only.fullName) : null);

  // Connecting an account goes on to pages of its own, which would stand under this tray.
  const focused = useIsFocused();
  const { close } = sheet;
  useEffect(() => {
    if (!focused) close();
  }, [focused, close]);

  const change = (next: string) => {
    write(next);
    setRefused(false);
  };
  const go = (url: string) => {
    const href = installHref.link(url) as never;
    sheet.close(() => (replaces ? router.replace(href) : router.push(href)));
  };
  const refuse = () => {
    errorHaptic();
    setRefused(true);
  };
  const paste = async () => {
    const held = (await Clipboard.getStringAsync().catch(() => "")).trim();
    if (!held) return focusField(input.current);
    const pasted = githubSkillLink(held);
    write(pasted ?? held.slice(0, LONGEST));
    if (pasted) go(pasted);
    else refuse();
  };
  // Several still answer to what was typed: one of them is picked, not guessed.
  const onward = () => (link ? go(link) : others.length > 0 ? undefined : refuse());
  const hint = connected ? t("mobile.skills.linkOrName") : "https://github.com/…";
  return (
    <>
      <SheetTitle
        title={t("skills.githubUrl")}
        subtitle={t("skills.githubHelp")}
        under={
          <SearchField
            ref={input}
            icon="link"
            value={text}
            onChangeText={change}
            placeholder={hint}
            accessibilityLabel={t("skills.githubUrl")}
            showCancel={false}
            maxLength={LONGEST}
            autoCapitalize="none"
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={onward}
          />
        }
      />
      {refused && !link && found.length === 0 ? (
        <Note icon="x" live>
          {t("skills.githubInvalid")}
        </Note>
      ) : null}
      {found.length > 0 ? (
        <Loaded>
          <GroupedHeader>{t("skills.connectedRepos")}</GroupedHeader>
          <GroupedList>
            {found.slice(0, REPOS).map((r) => (
              <GroupedRow
                key={r.fullName}
                label={r.fullName}
                {...(r.private ? { value: t("repos.private") } : {})}
                chevron
                onPress={() => {
                  forget();
                  go(githubRepoLink(r.fullName));
                }}
              />
            ))}
          </GroupedList>
          {found.length > REPOS ? <GroupedFooter>{t("skills.reposMore")}</GroupedFooter> : null}
        </Loaded>
      ) : connected && !link && !refused ? (
        <Text variant="small">{typed ? t("common.noMatch", { q: typed }) : t("repos.none")}</Text>
      ) : null}
      {connected && !githubSkillLink(typed) ? <AppOnlyRepos /> : null}
      <SheetFoot>
        {typed ? (
          <Button
            variant="primary"
            wide
            label={t("common.continue")}
            disabled={!link && others.length > 0}
            onPress={onward}
          />
        ) : (
          <Button variant="primary" wide label={t("mobile.connectors.paste")} onPress={() => void paste()} />
        )}
      </SheetFoot>
    </>
  );
}
