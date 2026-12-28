import type { GitHubRoutineFilter, RoutineEvent } from "@agenteschat/client";
import { joinNames } from "@agenteschat/client/lib/format";
import {
  MAX_RUNS_PER_PR,
  runsPerPrOf,
  splitLogins,
  splitPaths,
  splitRepos,
} from "@agenteschat/client/lib/routine-github";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput } from "react-native";
import {
  fieldText,
  GROUPED_ROW,
  GroupedField,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Text,
} from "@/ui";
import { router } from "@/ui/navigation";
import { closeOptionPick, openOptionPick } from "../dashboards/option-pick";
import { Gap } from "../settings/parts";
import { Face } from "../shared/Face";
import { useColors, useDirectory } from "../shared/hooks";

type ListKey = "repos" | "prAuthors" | "paths" | "ignorePaths";
const SPLIT = { repos: splitRepos, prAuthors: splitLogins, paths: splitPaths, ignorePaths: splitPaths };

/**
 * A GitHub pull request routine's filters on the phone (the web's `GitHubRoutineFilters`): lists typed with commas or
 * spaces, the two switches, whose comments count, and the runs a pull request gets a day. `onValid`: whether all
 * that's typed is something the routine takes.
 */
export function GitHubFilterFields({
  event,
  value,
  onChange,
  onValid,
}: {
  event: RoutineEvent;
  value: GitHubRoutineFilter;
  onChange: (next: (x: GitHubRoutineFilter) => GitHubRoutineFilter) => void;
  onValid: (valid: boolean) => void;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const dir = useDirectory();
  const members = useMemo(
    () => [...dir.memberById.values()].sort((a, b) => a.name.localeCompare(b.name)),
    [dir.memberById],
  );
  useEffect(() => () => closeOptionPick(), []);
  const commenters = members.filter((m) => value.commentAuthors.includes(m.userId)).map((m) => m.name);
  const [text, setText] = useState(() => ({
    repos: value.repos.join(", "),
    prAuthors: value.prAuthors.join(", "),
    paths: value.paths.join(", "),
    ignorePaths: value.ignorePaths.join(", "),
    cap: String(value.maxRunsPerPr),
  }));
  const bad = (key: ListKey) => SPLIT[key](text[key]).invalid.length > 0;
  const capBad = runsPerPrOf(text.cap) === null;
  const type = (key: ListKey | "cap", typed: string) => {
    const next = { ...text, [key]: typed };
    setText(next);
    const lists = (["repos", "prAuthors", "paths", "ignorePaths"] as const).map((k) => SPLIT[k](next[k]));
    const cap = runsPerPrOf(next.cap);
    onValid(cap !== null && lists.every((l) => l.invalid.length === 0));
    onChange((x) =>
      key === "cap" ? { ...x, maxRunsPerPr: cap ?? x.maxRunsPerPr } : { ...x, [key]: SPLIT[key](typed).valid },
    );
  };
  const input = [fieldText("callout"), styles.input, { color: c.ink }];
  const field = (key: ListKey, label: string, example: string, invalid: string) => (
    <>
      <GroupedList>
        <GroupedField stacked label={label}>
          <TextInput
            value={text[key]}
            onChangeText={(typed) => type(key, typed)}
            placeholder={example}
            placeholderTextColor={c.faint}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={label}
            style={input}
          />
        </GroupedField>
      </GroupedList>
      {bad(key) ? (
        <Text variant="footnote" tone="danger" style={styles.error} accessibilityLiveRegion="polite">
          {invalid}
        </Text>
      ) : null}
    </>
  );
  return (
    <>
      <GroupedHeader>{t("routines.github.title")}</GroupedHeader>
      {field("repos", t("routines.github.repos"), t("routines.github.reposExample"), t("routines.github.reposInvalid"))}
      <Gap />
      <GroupedList>
        <GroupedRow
          label={t("routines.github.byOurAgents")}
          labelLines={0}
          toggle={value.byOurAgents}
          onPress={() => onChange((x) => ({ ...x, byOurAgents: !x.byOurAgents }))}
        />
      </GroupedList>
      <Gap />
      {field(
        "prAuthors",
        t("routines.github.authors"),
        t("routines.github.authorsExample"),
        t("routines.github.authorsInvalid"),
      )}
      {event === "github.pr_comment" ? (
        <>
          <GroupedHeader>{t("routines.github.commenters")}</GroupedHeader>
          <GroupedList>
            <GroupedRow
              icon="person"
              label={commenters.length > 0 ? joinNames(commenters, t) : t("repos.choose")}
              chevron
              onPress={() => {
                openOptionPick({
                  many: true,
                  title: t("routines.github.commenters"),
                  options: members.map((m) => ({
                    key: m.userId,
                    label: m.name,
                    ...(m.email ? { sub: m.email } : {}),
                    leading: <Face who={{ type: "person", id: m.userId }} size={GROUPED_ROW.lead} live={false} />,
                  })),
                  values: value.commentAuthors,
                  apply: (commentAuthors) => onChange((x) => ({ ...x, commentAuthors })),
                });
                router.push("/option-pick");
              }}
            />
          </GroupedList>
          <GroupedFooter>{t("routines.github.commentersHint")}</GroupedFooter>
        </>
      ) : null}
      <Gap />
      {field("paths", t("routines.github.paths"), t("routines.github.pathsExample"), t("routines.github.pathsInvalid"))}
      <Gap />
      {field(
        "ignorePaths",
        t("routines.github.ignorePaths"),
        t("routines.github.ignorePathsExample"),
        t("routines.github.pathsInvalid"),
      )}
      <Gap />
      <GroupedList>
        <GroupedRow
          label={t("routines.github.sameRepoOnly")}
          labelLines={0}
          toggle={value.sameRepoOnly}
          onPress={() => onChange((x) => ({ ...x, sameRepoOnly: !x.sameRepoOnly }))}
        />
        <GroupedField stacked label={t("routines.github.cap")}>
          <TextInput
            value={text.cap}
            onChangeText={(typed) => type("cap", typed)}
            keyboardType="number-pad"
            accessibilityLabel={t("routines.github.cap")}
            style={input}
          />
        </GroupedField>
      </GroupedList>
      {capBad ? (
        <Text variant="footnote" tone="danger" style={styles.error} accessibilityLiveRegion="polite">
          {t("routines.github.capInvalid", { max: MAX_RUNS_PER_PR })}
        </Text>
      ) : (
        <GroupedFooter>{t("routines.github.capExample", { max: MAX_RUNS_PER_PR })}</GroupedFooter>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  input: { paddingVertical: 2, paddingHorizontal: 0 },
  error: { paddingTop: 7, paddingHorizontal: 16 },
});
