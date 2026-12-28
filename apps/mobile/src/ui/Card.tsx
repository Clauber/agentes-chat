import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { OnCard } from "./on-card";
import { cardEdge } from "./palette";
import { Row, type RowProps } from "./Row";
import { SOFT_RADIUS } from "./radius";
import { useTheme } from "./theme";

export interface CardProps {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * What holds something to act on. On a screen's paper (ADR 0339) one soft card with no edge and no shadow; in a
 * conversation, white in its hairline, as everything a message carries. Rows placed directly inside get a hairline
 * between them, from where their words start.
 */
export function Card({ children, style }: CardProps) {
  const { colors, scheme, paper } = useTheme();
  let index = 0;
  const content = Children.map(children, (child) => {
    if (isValidElement<RowProps>(child) && child.type === Row) {
      const divided = index > 0;
      index++;
      return divided ? cloneElement(child, { divider: child.props.divider ?? true }) : child;
    }
    return child;
  });
  return (
    <OnCard.Provider value={paper}>
      <View style={[styles.card, { backgroundColor: colors.raised }, paper ? null : cardEdge(scheme), style]}>
        {content}
      </View>
    </OnCard.Provider>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: SOFT_RADIUS, borderCurve: "continuous", overflow: "hidden" },
});
