import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AccessibilityActionEvent } from "react-native";
import { haptics, Pressable } from "@/ui";
import { heldTouch } from "@/ui/held-touch";
import { SPACE } from "@/ui/rhythm";

/** Where what stands for an agent leads (its row, its card), besides its own press: one object for all of them. */
export interface AgentDoors {
  /** The agent's page. */
  page: (agentId: string) => void;
  /** Its menu, at the finger. */
  hold: (agentId: string) => void;
}

/**
 * An agent's face as a door of its own in the row or the card that stands for the agent: a press opens its page, a hold
 * the same menu as the rest. `shut`: no page to open from here, and the face is one with what is around it. The words
 * beside it name the agent, so a screen reader hears one thing and finds the page among its actions (`useDoorActions`).
 */
export function FaceDoor({
  agentId,
  doors,
  shut,
  children,
}: {
  agentId: string;
  doors: AgentDoors;
  shut: boolean;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessible={false}
      disabled={shut}
      hitSlop={SPACE[2]}
      onPress={() => doors.page(agentId)}
      onLongPress={() => {
        haptics.medium();
        heldTouch.set(true);
        doors.hold(agentId);
      }}
      style={({ pressed }) => (pressed ? PRESSED : null)}
    >
      {children}
    </Pressable>
  );
}

const PRESSED = { opacity: 0.6 };

/** The same doors as a screen reader's actions on the whole: the page (`page`: it has one the press doesn't open), the menu. */
export function useDoorActions(agentId: string, doors: AgentDoors, page: boolean) {
  const { t } = useTranslation();
  return {
    accessibilityActions: [
      ...(page ? [{ name: "page", label: t("profile.viewProfile") }] : []),
      { name: "menu", label: t("common.more") },
    ],
    onAccessibilityAction: ({ nativeEvent }: AccessibilityActionEvent) =>
      nativeEvent.actionName === "page" ? doors.page(agentId) : doors.hold(agentId),
  };
}
