import { memo, useState } from "react";
import { StyleSheet } from "react-native";
import Animated, { Keyframe, type SharedValue } from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import { Text, useTheme } from "@/ui";
import { motion } from "@/ui/theme";
import { WorkspaceMark } from "../me/WorkspacesPages";
import { isMine, workspaceLabel } from "../me/workspaces-logic";
import { useMyFace } from "../shared/tabHeader";
import { BAR_NAME, BarTitle } from "./BarTitle";

const MARK = 32;

/** Another workspace: its mark and its name come in as its home slides back over the menu. */
const MARK_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.5 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: motion.easeOut },
})
  .duration(320)
  .delay(80);
const NAME_IN = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 8 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: motion.easeOut },
})
  .duration(motion.unfold)
  .delay(130);

/**
 * The workspace you are in, as Conversas' title (`BarTitle`): its mark and its name, in the bar itself, and the door to
 * the menu under the app, where the others are. A personal workspace of yours is your name alone: your photo already
 * ends the bar.
 */
export const WorkspaceTitle = memo(function WorkspaceTitle({ y }: { y: SharedValue<number> }) {
  const { reducedMotion } = useTheme();
  const { org, orgs, orgId } = useOrg();
  const face = useMyFace();
  // The first name is there with the bar; one that takes its place comes in.
  const [at, setAt] = useState({ orgId, moved: false });
  if (at.orgId !== orgId) setAt({ orgId, moved: true });
  const comes = at.moved && !reducedMotion;
  if (!org) return null;
  const name = workspaceLabel(org, orgs, face.name);
  return (
    <BarTitle y={y} said={name}>
      {isMine(org) ? null : (
        <Animated.View key={`mark ${orgId}`} {...(comes ? { entering: MARK_IN } : {})}>
          <WorkspaceMark org={org} size={MARK} />
        </Animated.View>
      )}
      <Animated.View key={`name ${orgId}`} style={styles.words} {...(comes ? { entering: NAME_IN } : {})}>
        <Text variant="display2" numberOfLines={1} style={BAR_NAME}>
          {name}
        </Text>
      </Animated.View>
    </BarTitle>
  );
});

const styles = StyleSheet.create({ words: { flexShrink: 1 } });
