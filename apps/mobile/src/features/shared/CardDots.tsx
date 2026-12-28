import { Platform } from "react-native";
import { DECISION_CLEAR, Icon, IconButton } from "@/ui";
import { useColors } from "./hooks";

const ANDROID = Platform.OS === "android";

/**
 * How far the ⋯'s box stands from its card's edge, its circle 8 like the decision's keys: on Android the box is
 * Material's 48 target around that circle, 4 wider on each side.
 */
export const DOTS_END = ANDROID ? DECISION_CLEAR / 2 : DECISION_CLEAR;

/** What a card's ⋯ says and opens (`decisionMenu`). */
export interface CardMenu {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}

/** The ⋯ at the end of a request card's first line, quieter than the words: what else can be done about it. */
export function CardDots({ menu }: { menu: CardMenu }) {
  const c = useColors();
  return (
    <IconButton
      icon="more"
      mark={<Icon name="more" size={ANDROID ? 22 : 20} color={c.muted} />}
      label={menu.label}
      disabled={menu.disabled ?? false}
      onPress={menu.onPress}
    />
  );
}
