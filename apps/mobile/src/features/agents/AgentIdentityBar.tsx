import type { Agent } from "@agenteschat/client";
import { StyleSheet, View } from "react-native";
import { SCREEN_X, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { AgentFace } from "../shared/Face";

export function AgentIdentityBar({
  agent,
  inset = false,
}: {
  agent: Pick<Agent, "id" | "name" | "handle" | "role">;
  /** Apply page horizontal padding when the parent screen does not pad edge-to-edge children. */
  inset?: boolean;
}) {
  const role = agent.role.trim();
  const meta = [`@${agent.handle}`, role || null].filter(Boolean).join(" · ");
  return (
    <View style={[styles.bar, inset ? styles.inset : null]}>
      <AgentFace agentId={agent.id} size={36} live={false} />
      <View style={styles.text}>
        <Text variant="title" numberOfLines={0}>
          {agent.name}
        </Text>
        {meta ? (
          <Text variant="footnote" tone="muted" numberOfLines={0}>
            {meta}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[3],
    paddingVertical: SPACE[2],
    marginBottom: SPACE[2],
  },
  inset: {
    paddingHorizontal: SCREEN_X,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
});
