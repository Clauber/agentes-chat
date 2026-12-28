import { keys, useApi, useChannelMembers, useCodeSession } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { confirmAction, GROUPED_ROW, GroupedFooter, GroupedList, GroupedRow, SCREEN_X, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useErrorToast, useMeId, useOrgId } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { CODING_HREF } from "./logic";

/**
 * Who is in a session (ADR 0215), pushed from its "…": its agent first ("trabalha na worktree"), whoever opened it,
 * then whoever an @ brought in. Whoever opened it, or an admin, takes someone out (the row's button, as the app's
 * lists remove); anyone else leaves (and goes back to Code). Bringing someone in is an @ in the conversation.
 */
export function PeopleScreen({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const meId = useMeId();
  const api = useApi();
  const qc = useQueryClient();
  const dir = useDirectory();
  const failed = useErrorToast();
  const read = useCodeSession(orgId, sessionId);
  const session = read.data;
  const members = useChannelMembers(orgId, session?.channelId ?? "", Boolean(session));
  const remove = useMutation({
    mutationFn: (m: { type: "agent" | "person"; id: string }) =>
      api.chat.removeMember(orgId, session?.channelId ?? "", m.type === "agent" ? { agentId: m.id } : { userId: m.id }),
    onSuccess: (_, m) => {
      void qc.invalidateQueries({ queryKey: keys.channelMembers(orgId, session?.channelId ?? "") });
      void qc.invalidateQueries({ queryKey: keys.roster(orgId, session?.channelId ?? "") });
      // Out of it myself: the session isn't mine to see any more.
      if (m.type === "person" && m.id === meId) router.dismissTo(CODING_HREF as never);
    },
    onError: failed,
  });
  const rank = (m: { type: string; id: string }) =>
    m.type === "agent" && m.id === session?.agentId ? 0 : m.id === session?.createdBy ? 1 : 2;
  const people = [...(members.data ?? [])]
    .filter((m): m is { type: "agent" | "person"; id: string } => m.type === "agent" || m.type === "person")
    .sort((a, b) => rank(a) - rank(b));
  const manages = Boolean(session && (session.createdBy === meId || can(org, "manage_channels")));
  return (
    <PaperScreen title={t("codeSessions.who.label")}>
      <View style={styles.body}>
        {read.isError && !session ? (
          <LoadFailed error={read.error} onRetry={() => void read.refetch()} />
        ) : members.isError && !members.data ? (
          <LoadFailed error={members.error} onRetry={() => void members.refetch()} />
        ) : !session || members.isLoading ? (
          <SkeletonList rows={3} />
        ) : (
          <>
            <GroupedList>
              {people.map((p) => {
                const core = rank(p) < 2;
                const self = p.type === "person" && p.id === meId;
                const name = dir.nameOf(p);
                return (
                  <GroupedRow
                    key={`${p.type}:${p.id}`}
                    leading={<Face who={p} size={GROUPED_ROW.lead} live={false} />}
                    label={name}
                    {...(core
                      ? { sub: rank(p) === 0 ? t("codeSessions.who.agent") : t("codeSessions.who.opener") }
                      : {})}
                    {...(!core && (self || manages)
                      ? {
                          remove: {
                            label: self ? t("codeSessions.who.leave") : t("codeSessions.who.remove", { name }),
                            // Asked first: out of it, the session and its conversation are gone from their list.
                            onPress: () =>
                              confirmAction({
                                title: self ? t("mobile.coding.leaveTitle") : t("mobile.coding.removeTitle", { name }),
                                text: self ? t("mobile.coding.leaveText") : t("mobile.coding.removeText"),
                                action: self ? t("codeSessions.who.leave") : t("mobile.coding.removeConfirm"),
                                onConfirm: () => remove.mutate(p),
                              }),
                          },
                        }
                      : {})}
                  />
                );
              })}
            </GroupedList>
            <GroupedFooter>{t("codeSessions.who.invite")}</GroupedFooter>
          </>
        )}
      </View>
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[4] },
});
