import { type FormerAgent, useFormerAgents, useUnarchiveAgent } from "@agenteschat/client";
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
import { successHaptic } from "../shared/parts";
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

/** Them as a list: they have no page, so a press asks what to do with one, and a swipe to the right brings it back. */
export function ArchivedAgents({ agents }: { agents: readonly FormerAgent[] }) {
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
        {agents.map((a) => (
          <Animated.View key={a.id} {...motions}>
            <SwipeRow
              left={{
                label: t("team.restore"),
                word: t("mobile.chats.swipe.restore"),
                icon: "undo",
                onAction: () => restore(a),
              }}
            >
              {/* The swipe's key stands under the row, so the row is opaque. */}
              <View style={{ backgroundColor: c.bg }}>
                <ListRow
                  onPress={() => ask(a)}
                  accessibilityRole="button"
                  accessibilityLabel={saidOnce(a.name, a.role.trim(), stands)}
                  accessibilityActions={[{ name: "restore", label: t("team.restore") }]}
                  onAccessibilityAction={() => restore(a)}
                  opens={false}
                  leading={<AgentFace agentId={a.id} size={avatar} mode="rest" live={false} />}
                  title={a.name}
                  sub={
                    <Text variant="small" tone="muted" numberOfLines={1} style={[LIST_PREVIEW, styles.words]}>
                      {a.role.trim() || stands}
                    </Text>
                  }
                />
              </View>
            </SwipeRow>
          </Animated.View>
        ))}
      </View>
    </LayoutAnimationConfig>
  );
}

const styles = StyleSheet.create({ words: { flexShrink: 1 } });
