/** What a row opens when it is held (its menu, at the finger), found by a screen reader among the row's actions. */
export const heldRow = (label: string, open: () => void) => ({
  onLongPress: open,
  accessibilityActions: [{ name: "menu", label }],
  onAccessibilityAction: open,
});
