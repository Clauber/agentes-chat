import type { ReactElement } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Icon } from "./Icon";
import type { IconName } from "./icons.data";
import { ANDROID_MENU_CORNER } from "./rhythm";
import { useTheme } from "./theme";

/**
 * Jetpack Compose's Material 3 views through Expo UI, for what Android draws of its own over the screen (its menus).
 * Loaded only there.
 */
const compose =
  Platform.OS === "android" ? (require("@expo/ui/jetpack-compose") as typeof import("@expo/ui/jetpack-compose")) : null;
const composeModifiers =
  Platform.OS === "android"
    ? (require("@expo/ui/jetpack-compose/modifiers") as typeof import("@expo/ui/jetpack-compose/modifiers"))
    : null;
/** The menu's anchor is its parent's whole box (Compose places the menu from its anchor's edges). */
const ANCHOR = composeModifiers ? [composeModifiers.fillMaxSize()] : [];

/** A menu row's icon: Material 3's list item leading icon (ListTokens.ItemLeadingIconSize). */
const MENU_ICON = 24;
/** Over whatever it covers, white over a white page too: past Material's own 3, whose edge there is hardly seen. */
const MENU_SHADOW = 8;

/** One row of a menu. */
export interface MenuRow {
  key: string;
  label: string;
  /** A second line under the label. */
  sub?: string | undefined;
  icon?: IconName | undefined;
  /** What leads it in the icon's place (a face). */
  lead?: ReactElement | undefined;
  /** One of several ways, and whether it is the one in effect. */
  checked?: boolean | undefined;
  destructive?: boolean | undefined;
  /** Shown, not pickable. */
  disabled?: boolean | undefined;
  /** It opens a group: a line over it. */
  starts?: boolean | undefined;
  /** The words over the group it opens. */
  heading?: string | undefined;
}

/**
 * The app's menu on Android (ADR 0339): Jetpack Compose's `DropdownMenu` through Expo UI, from the box it fills, which
 * it takes no touch from. It drops under that box and stays on the screen (at the screen's end, its end on the box's),
 * white over the page and its cards (a step lighter than them in dark), its corners `ANDROID_MENU_CORNER`, with the rest
 * Compose's own (rows 112 to 280 wide): each row a 24-point icon or a face, and its words at the size a list's are. One
 * of several ways has a check before its words, or at its end where a picture leads it, so the pictures of a menu stand
 * in one column; it is read as selected. A destructive one is in the danger color.
 */
export function ComposeMenu({
  open,
  rows,
  overKeys = false,
  onPick,
  onClose,
}: {
  open: boolean;
  rows: readonly MenuRow[];
  /** It takes no focus, which would close the keyboard: the way back and a screen reader don't reach it then. */
  overKeys?: boolean;
  onPick: (index: number) => void;
  onClose: () => void;
}) {
  const { colors, scheme } = useTheme();
  if (!compose || !composeModifiers) return null;
  const { Column, DropdownMenu, DropdownMenuItem, Host, HorizontalDivider, RNHostView, SelectableDropdownMenuItem } =
    compose;
  const { Text: Label } = compose;
  const { padding } = composeModifiers;
  // React Native's drawing hosted in the Compose row (an icon is the app's own on Android).
  const hosted = (part: ReactElement) => <RNHostView matchContents>{part}</RNHostView>;
  const lead = (r: MenuRow) =>
    r.lead ??
    (r.icon ? <Icon name={r.icon} size={MENU_ICON} color={r.destructive ? colors.danger : colors.ink2} /> : null);
  // A choice's check, over the same room in the rows with none.
  const mark = (r: MenuRow) => (
    <View style={styles.mark}>
      {r.checked ? <Icon name="check" size={20} color={r.destructive ? colors.danger : colors.ink} /> : null}
    </View>
  );
  // A row's words (Compose's text takes no style from the row: it is set here), its second line under them in Body
  // Small, in the muted ink.
  const words = (r: MenuRow) => {
    const ink = r.disabled ? colors.faint : r.destructive ? colors.danger : colors.ink;
    const label = (
      <Label color={ink} style={{ typography: "bodyLarge" }}>
        {r.label}
      </Label>
    );
    if (!r.sub) return label;
    return (
      <Column>
        {label}
        <Label color={colors.muted} style={{ typography: "bodySmall" }}>
          {r.sub}
        </Label>
      </Column>
    );
  };
  const row = (r: MenuRow, i: number) => {
    const before = lead(r);
    const pick = () => onPick(i);
    if (r.checked === undefined)
      return (
        <DropdownMenuItem key={r.key} enabled={!r.disabled} onClick={pick}>
          {before ? <DropdownMenuItem.LeadingIcon>{hosted(before)}</DropdownMenuItem.LeadingIcon> : null}
          <DropdownMenuItem.Text>{words(r)}</DropdownMenuItem.Text>
        </DropdownMenuItem>
      );
    const Row = SelectableDropdownMenuItem;
    const first = hosted(before ?? mark(r));
    return (
      <Row
        key={r.key}
        selected={r.checked}
        enabled={!r.disabled}
        onClick={pick}
        colors={{ containerColor: colors.lift, selectedContainerColor: colors.lift }}
      >
        {r.checked ? (
          <Row.SelectedLeadingIcon>{first}</Row.SelectedLeadingIcon>
        ) : (
          <Row.LeadingIcon>{first}</Row.LeadingIcon>
        )}
        <Row.Text>{words(r)}</Row.Text>
        {before ? <Row.TrailingContent>{hosted(mark(r))}</Row.TrailingContent> : null}
      </Row>
    );
  };
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Host colorScheme={scheme} style={StyleSheet.absoluteFill}>
        <DropdownMenu
          expanded={open}
          onDismissRequest={onClose}
          properties={{ focusable: !overKeys }}
          color={colors.lift}
          cornerRadius={ANDROID_MENU_CORNER}
          shadowElevation={MENU_SHADOW}
          modifiers={ANCHOR}
        >
          <DropdownMenu.Items>
            {rows.flatMap((r, i) => [
              // Material 3's divider between groups, 8 above and below it.
              ...(i > 0 && (r.starts || r.heading)
                ? [
                    <HorizontalDivider
                      key={`${r.key}:line`}
                      color={colors.separator}
                      modifiers={[padding(0, 8, 0, 8)]}
                    />,
                  ]
                : []),
              ...(r.heading
                ? [
                    <Label
                      key={`${r.key}:heading`}
                      color={colors.muted}
                      style={{ typography: "labelMedium" }}
                      modifiers={[padding(12, 8, 12, 4)]}
                    >
                      {r.heading}
                    </Label>,
                  ]
                : []),
              row(r, i),
            ])}
          </DropdownMenu.Items>
        </DropdownMenu>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { width: MENU_ICON, height: MENU_ICON, alignItems: "center", justifyContent: "center" },
});
