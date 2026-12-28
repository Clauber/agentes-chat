import { useMemoryAction, useOrgMemories } from "@agenteschat/client";
import { opensDetails } from "@agenteschat/client/lib/audience";
import { can } from "@agenteschat/client/lib/permissions";
import { memoryLine } from "@agenteschat/client/lib/proposals";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import {
  Button,
  confirmAction,
  EmptyState,
  GroupedList,
  GroupedRow,
  PageChip,
  SCREEN_X,
  SkeletonList,
  Text,
  useReducedMotion,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { PAGE_X } from "@/ui/page";
import { SPACE } from "@/ui/rhythm";
import { canEditMemories } from "../agents/logic";
import { MemoryFix } from "../agents/MemoryFix";
import { agentHref } from "../agents/split";
import { useMemoryOriginText } from "../agents/useMemoryOriginText";
import { useFailed } from "../routines/hooks";
import { moreAction } from "../settings/parts";
import { AgentFace } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { genderOf } from "../shared/logic";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack, successHaptic } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";

/**
 * One memory (ADR 0339), named by what it is, over whose it is: what it says, whole, and what is known of it: where it
 * came from, who confirmed it, how often it was used, what it said before. Setting it right is the page's one button.
 * Forgetting it and making it every agent's are in the bar's menu, for whoever may.
 */
export function MemoryPage({ id }: { id: string }) {
  return (
    <SheetHostProvider>
      <Kept id={id} />
    </SheetHostProvider>
  );
}

function Kept({ id }: { id: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const meId = useMeId();
  const { org } = useOrg();
  const dir = useDirectory();
  const toast = useToast();
  const failed = useFailed();
  const sheet = useSheet();
  const originText = useMemoryOriginText();
  const memories = useOrgMemories(orgId);
  const m = memories.data?.find((x) => x.id === id);
  const agentId = m?.agentId ?? "";
  const action = useMemoryAction(orgId, agentId);
  const reduced = useReducedMotion();
  const agent = dir.anyAgent(agentId);
  const name = dir.nameOf({ type: "agent", id: agentId });
  const [details, setDetails] = useState(false);
  if (!m) {
    // Still loading: the rows' shape; a list that didn't load is not a memory that's gone.
    return (
      <PaperScreen title={t("mobile.memory.title")}>
        {memories.isLoading ? (
          <SkeletonList rows={3} />
        ) : memories.isError && !memories.data ? (
          <LoadFailed error={memories.error} onRetry={() => void memories.refetch()} size="page" />
        ) : (
          <EmptyState size="page" icon="brain" title={t("mobile.memory.gone")} />
        )}
      </PaperScreen>
    );
  }
  /** Changes it and leaves: it is no longer what this page shows. */
  const change = (input: Parameters<typeof action.mutate>[0], done: string) =>
    action.mutate(input, {
      onSuccess: () => {
        successHaptic();
        toast({ title: done, agentId });
        goBack();
      },
      onError: failed,
    });
  const forget = () =>
    confirmAction({
      title: t("mobile.memory.forgetTitle"),
      text: t("mobile.memory.forgetText", { name }),
      action: t("mobile.intentAgents.fix.forget"),
      onConfirm: () => change({ type: "archive", id: m.id, archived: true }, t("mobile.intentAgents.fix.forgotten")),
    });
  const editable = canEditMemories(agent, { id: meId, org });
  // Tornar do time (ADR 0167): who reviews memory makes it every agent's, its copies archived.
  const teams = can(org, "review_memory") && !m.howTo && !m.playbook && m.kind !== "lesson";
  const fix = () =>
    sheet.open(
      <MemoryFix
        memory={m}
        agentId={agentId}
        agentName={name}
        g={genderOf(name)}
        source={originText(m)}
        onSee={undefined}
        onDone={sheet.close}
      />,
    );
  const more = moreAction(
    t("mobile.memory.title"),
    [
      ...(teams
        ? [
            {
              icon: "members" as const,
              sf: "person.2" as const,
              label: t("teamMemory.make"),
              onPress: () => change({ type: "team", id: m.id }, t("teamMemory.made")),
            },
          ]
        : []),
      ...(editable
        ? [
            {
              icon: "trash" as const,
              sf: "trash" as const,
              label: t("mobile.intentAgents.fix.forget"),
              destructive: true,
              section: "out",
              onPress: forget,
            },
          ]
        : []),
    ].map((i) => ({ ...i, disabled: action.isPending })),
    { label: t("common.more"), cancel: t("common.cancel") },
  );
  const page = agent && opensDetails(agent) ? { onPress: () => router.push(agentHref(agentId)) } : {};
  return (
    <PaperScreen
      title={t(m.howTo || m.playbook ? "agentPage.memory.howTo" : `memory.kinds.${m.kind}`)}
      chips={<PageChip leading={<AgentFace agentId={agentId} size={22} live={false} />} label={name} {...page} />}
      {...(more ? { actions: [more] } : {})}
      {...(editable
        ? {
            foot: (
              <Button variant="primary" wide label={t("mobile.memory.fix")} disabled={action.isPending} onPress={fix} />
            ),
          }
        : {})}
    >
      <Text variant="title3" style={styles.says} selectable>
        {m.summary ?? memoryLine(t, m)}
      </Text>
      <View style={styles.facts}>
        <GroupedList>
          <GroupedRow icon="chat" label={originText(m)} labelLines={0} />
          {m.verified ? <GroupedRow icon="check" label={t("mobile.memory.confirmed")} labelLines={0} /> : null}
          {m.uses > 0 ? (
            <GroupedRow icon="chart" label={t("mobile.memory.uses", { count: m.uses })} labelLines={0} />
          ) : null}
          {m.supersedes ? (
            <GroupedRow icon="clock" label={t("mobile.memory.before", { text: m.supersedes })} labelLines={0} />
          ) : null}
          {m.summary ? (
            <GroupedRow
              icon="list"
              label={t("mobile.memory.details")}
              more={details}
              onPress={() => setDetails((v) => !v)}
            />
          ) : null}
        </GroupedList>
      </View>
      {m.summary && details ? (
        <Animated.View entering={reduced ? undefined : FadeIn.duration(160)}>
          <Text variant="small" tone="muted" selectable style={styles.whole}>
            {memoryLine(t, m)}
          </Text>
        </Animated.View>
      ) : null}
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  says: { paddingHorizontal: PAGE_X, paddingTop: SPACE[4] },
  facts: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[6] },
  whole: { paddingHorizontal: PAGE_X, paddingTop: SPACE[4] },
});
