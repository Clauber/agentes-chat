import { type FormerAgent, useFormerAgents, useUnarchiveAgent, useUnarchiveAgents } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { LIST_PREVIEW, ListRow, SwipeRow, Text, useReducedMotion, useRowSize, useToast } from "@/ui";
import { CLOSES_UP, FADE_OUT } from "@/ui/entrances";
import { chooseAction } from "../settings/parts";
import { AgentFace } from "../shared/Face";
import { useColors, useOrgId } from "../shared/hooks";
import { saidOnce } from "../shared/logic";
import { PickMark, successHaptic } from "../shared/parts";
import { useBulkToast } from "./bulk-toast";
import { openAgentDelete } from "./DeleteAgentScreen";

/**
 * The archived agents I may bring back, or delete for good (ADR 0082): the server says so of each one (ADR 0085 addendum
 * of 2026-11-17), so somebody's private agent stays out of reach.
 */
export function useArchivedAgents(): { archived: readonly FormerAgent[]; refetch: () => Promise<unknown> } {
  const { data: former, refetch } = useFormerAgents(useOrgId());
  const archived = useMemo(() => (former ?? []).filter((a) => a.canManage === true && !a.deleted), [former]);
  return { archived, refetch };
}

/**
 * Several of them back at once: `restore` says how many came back and names the ones that didn't, which it gives back to
 * stay picked.
 */
export function useBringBack() {
  const { t } = useTranslation();
  const toast = useToast();
  const said = useBulkToast();
  const { mutateAsync, isPending } = useUnarchiveAgents(useOrgId());
  const restore = async (picked: readonly FormerAgent[]): Promise<readonly string[]> => {
    const ids = picked.map((a) => a.id);
    try {
      const { done, failed, error } = await mutateAsync(ids);
      const [one] = picked.filter((a) => done.includes(a.id));
      if (one) {
        successHaptic();
        toast({
          title:
            done.length === 1
              ? t("team.restored", agentGrammar(one.name))
              : t("team.restoredMany", { count: done.length }),
          icon: "check",
        });
      }
      if (failed.length > 0) said.failed(failed, error);
      return failed;
    } catch (error) {
      said.failed(ids, error);
      return ids;
    }
  };
  return { restore, busy: isPending };
}

/**
 * Them as a list: they have no page, so a press asks what to do with one, and a swipe to the right brings them back.
 * `picks`: the ones picked to come back together, while they are being picked.
 */
export function ArchivedAgents({
  agents,
  picks = null,
  onPick,
}: {
  agents: readonly FormerAgent[];
  picks?: ReadonlySet<string> | null;
  onPick?: (agentId: string) => void;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const { avatar } = useRowSize();
  const toast = useToast();
  const { mutateAsync: unarchive } = useUnarchiveAgent(useOrgId());
  const motions = useReducedMotion() ? null : { exiting: FADE_OUT, layout: CLOSES_UP };
  // Its row leaves as it comes back: the answer is the call's own, not the row's.
  const restore = (a: FormerAgent) =>
    void unarchive(a.id).then(
      () => {
        successHaptic();
        toast({ title: t("team.restored", agentGrammar(a.name)), icon: "check" });
      },
      (error: unknown) => toast({ title: errorText(t, error), icon: "x" }),
    );
  const ask = (a: FormerAgent) =>
    chooseAction(
      a.name,
      [
        { icon: "undo", label: t("team.restore"), onPress: () => restore(a) },
        {
          icon: "trash",
          label: t("agentPage.delete.button"),
          destructive: true,
          onPress: () => openAgentDelete(a.id),
        },
      ],
      t("common.cancel"),
    );
  const stands = t("mobile.agents.state.archived");
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <View collapsable={false}>
        {agents.map((a) => {
          const row = (
            <ListRow
              onPress={() => ask(a)}
              accessibilityRole="button"
              accessibilityLabel={saidOnce(a.name, a.role.trim(), stands)}
              accessibilityActions={[{ name: "restore", label: t("team.restore") }]}
              onAccessibilityAction={() => restore(a)}
              {...(picks
                ? {
                    onPress: () => onPick?.(a.id),
                    accessibilityRole: "checkbox" as const,
                    accessibilityState: { checked: picks.has(a.id) },
                    accessibilityActions: undefined,
                    trailing: <PickMark on={picks.has(a.id)} />,
                  }
                : {})}
              opens={false}
              leading={<AgentFace agentId={a.id} size={avatar} mode="rest" live={false} />}
              title={a.name}
              sub={
                <Text variant="small" tone="muted" numberOfLines={1} style={[LIST_PREVIEW, styles.words]}>
                  {a.role.trim() || stands}
                </Text>
              }
            />
          );
          return (
            <Animated.View key={a.id} {...motions}>
              <SwipeRow
                {...(picks
                  ? {}
                  : {
                      left: {
                        label: t("team.restore"),
                        word: t("mobile.chats.swipe.restore"),
                        icon: "undo" as const,
                        onAction: () => restore(a),
                      },
                    })}
              >
                {/* The swipe's key stands under the row, so the row is opaque. */}
                <View style={{ backgroundColor: c.bg }}>{row}</View>
              </SwipeRow>
            </Animated.View>
          );
        })}
      </View>
    </LayoutAnimationConfig>
  );
}

const styles = StyleSheet.create({ words: { flexShrink: 1 } });
