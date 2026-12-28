import { memo } from "react";
import { StyleSheet } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { Text } from "@/ui";
import { BAR_NAME, BarTitle } from "./BarTitle";

/** The name of a place in its own bar (Drive, Agentes, Caixa), as the workspace's stands in Conversas'. */
export const PlaceTitle = memo(function PlaceTitle({ y, title }: { y: SharedValue<number>; title: string }) {
  return (
    <BarTitle y={y} said={title}>
      <Text variant="display2" numberOfLines={1} style={[BAR_NAME, styles.name]}>
        {title}
      </Text>
    </BarTitle>
  );
});

const styles = StyleSheet.create({ name: { flexShrink: 1 } });
