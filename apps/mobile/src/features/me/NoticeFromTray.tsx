import type { NoticeFrom } from "@agenteschat/client";
import { useRoles, useSetNoticeFrom } from "@agenteschat/client";
import {
  coveredByAll,
  inNoticeFrom,
  NOTICE_FROM_KINDS,
  NOTICE_FROM_NOBODY,
  type NoticeFromKind,
  type NoticeFromRow,
  noticeFromGroups,
  noticeFromPeople,
  noticesNobody,
  noticesPicked,
  presentFrom,
  sameNoticeFrom,
  withNoticeFrom,
} from "@agenteschat/client/lib/notice-from";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import { markTerms } from "@agenteschat/client/lib/search-filters";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  GROUPED_ROW,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Locked,
  RoleMark,
  SearchField,
  Segmented,
  SheetFoot,
  SheetTitle,
  Text,
  useSheetWay,
  useToast,
} from "@/ui";
import { SHEET_GAP, SPACE } from "@/ui/rhythm";
import { useUnsavedGuard } from "../settings/parts";
import { Face } from "../shared/Face";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { successHaptic, Tile } from "../shared/parts";
import { useSteadyHeight } from "../shared/steady";

/** Someone a person may hear from, with their face. */
interface NoticeSubject extends NoticeFromRow {
  leading: ReactNode;
}

/** Everyone a person may hear from: all people, all agents, then each role, person and agent. Undefined while loading. */
export function useNoticeSubjects(): NoticeSubject[] | undefined {
  const { t } = useTranslation();
  const dir = useDirectory();
  const me = useMeId();
  const roles = useRoles(useOrgId());
  if (dir.loading || roles.isPending) return undefined;
  const face = (type: "person" | "agent", id: string) => (
    <Face who={{ type, id }} size={GROUPED_ROW.lead} live={false} />
  );
  return [
    {
      key: "people",
      name: t("noticePrefs.from.allPeople"),
      leading: <Tile icon="members" size={GROUPED_ROW.lead} />,
    },
    ...noticeFromPeople([...dir.memberById.values()].filter((m) => m.userId !== me)).map(({ person, ...row }) => ({
      ...row,
      leading: face("person", person.userId),
    })),
    ...sortRoles((roles.data?.roles ?? []).filter((r) => !isEveryone(r))).map((r) => ({
      key: `r:${r.id}` as const,
      name: r.name,
      detail: t("audience.roleMembers", { count: r.people }),
      leading: <RoleMark color={r.color} icon={r.icon} />,
    })),
    {
      key: "agents",
      name: t("noticePrefs.from.allAgents"),
      leading: <Tile icon="agent" size={GROUPED_ROW.lead} />,
    },
    ...dir.agents.map((a) => ({
      key: `a:${a.id}` as const,
      name: a.name,
      detail: a.role,
      leading: face("agent", a.id),
    })),
  ];
}

const KIND_NAMES = {
  people: "skills.access.people",
  roles: "skills.access.roles",
  agents: "noticePrefs.group.agents",
} as const;

/**
 * "Receber notificações de", the web's dialog: the people, roles and agents whose notifications I want, together, each
 * with a check in one list that a search and their kind narrow (ADR 0071 §8).
 */
export function NoticeFromTray({
  from,
  chosen,
  subjects,
}: {
  from: NoticeFrom | null | undefined;
  /** They decide already: with nothing changed there is nothing to save. */
  chosen: boolean;
  subjects: NoticeSubject[];
}) {
  const { t } = useTranslation();
  const { close, startAt } = useSheetWay();
  const toast = useToast();
  const save = useSetNoticeFrom(useOrgId());
  const [was] = useState(() => presentFrom(from ?? NOTICE_FROM_NOBODY, new Set(subjects.map((s) => s.key))));
  const [draft, setDraft] = useState(was);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<NoticeFromKind | "all">("all");
  const steady = useSteadyHeight(true);
  const dirty = !sameNoticeFrom(was, draft);
  const leave = useUnsavedGuard(dirty);
  const saved = useHoldWhileBusy(save.isPending);
  const typed = query.trim();
  const kinds = noticeFromGroups(subjects, { was }).map((g) => g.kind);
  const groups = noticeFromGroups(subjects, { was, kind: kind === "all" ? undefined : kind, typed });
  const submit = () =>
    void save.mutateAsync(draft).then(
      () => {
        successHaptic();
        toast({ title: t("common.saved"), icon: "check" });
        leave();
        saved(close);
      },
      () => toast({ title: t("noticePrefs.failed"), icon: "x" }),
    );
  return (
    <>
      <SheetTitle
        title={t("noticePrefs.from.title")}
        subtitle={t("noticePrefs.from.combine")}
        under={
          <View style={styles.tools}>
            <SearchField
              value={query}
              onChangeText={(words) => {
                setQuery(words);
                if (words.trim() !== typed) startAt?.(0);
              }}
              placeholder={t("noticePrefs.from.search")}
              accessibilityLabel={t("noticePrefs.from.search")}
              autoCorrect={false}
              returnKeyType="search"
              editable={!save.isPending}
            />
            <Segmented
              wide
              value={kind}
              onChange={(to) => {
                setKind(to as NoticeFromKind | "all");
                startAt?.(0);
              }}
              items={[
                { key: "all", label: t("notifications.filter.all") },
                ...NOTICE_FROM_KINDS.filter((k) => kinds.includes(k)).map((k) => {
                  const count = noticesPicked(draft, k);
                  return { key: k, label: t(KIND_NAMES[k]), ...(count > 0 ? { count } : {}) };
                }),
              ]}
            />
          </View>
        }
      />
      <View {...steady}>
        <Locked when={save.isPending}>
          <View style={styles.groups}>
            {groups.map((g) => (
              <View key={g.kind}>
                <GroupedHeader>{t(KIND_NAMES[g.kind])}</GroupedHeader>
                <GroupedList>
                  {g.rows.map((s) => {
                    const covered = coveredByAll(draft, s.key);
                    const on = covered || inNoticeFrom(draft, s.key);
                    return (
                      <GroupedRow
                        key={s.key}
                        leading={s.leading}
                        label={s.name}
                        {...(typed ? { labelParts: markTerms(s.name, [typed]) } : {})}
                        {...(s.detail?.trim() ? { sub: s.detail.trim() } : {})}
                        checked={on}
                        many
                        faint={covered}
                        disabled={covered}
                        onPress={() => setDraft((d) => withNoticeFrom(d, s.key, !on))}
                      />
                    );
                  })}
                </GroupedList>
              </View>
            ))}
            {groups.length === 0 ? (
              <Text variant="subhead" tone="muted" style={styles.none}>
                {t("common.noMatch", { q: typed })}
              </Text>
            ) : null}
          </View>
        </Locked>
      </View>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("common.save")}
          loading={save.isPending}
          disabled={!save.isPending && ((!dirty && chosen) || noticesNobody(draft))}
          onPress={submit}
        />
      </SheetFoot>
    </>
  );
}

const styles = StyleSheet.create({
  tools: { gap: SPACE[2] },
  groups: { gap: SHEET_GAP },
  none: { textAlign: "center", paddingVertical: SPACE[6] },
});
