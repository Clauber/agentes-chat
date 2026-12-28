import i18n from "i18next";
import { Alert } from "react-native";

/**
 * The system's confirmation before something that can't be undone here (the web's confirm dialogs). Leaving it is one
 * word everywhere, Cancel. Where what happens is itself a cancel ("Cancel follow-up"), leaving is Back: two buttons that
 * say cancel can't be told apart.
 */
export function confirmAction({
  title,
  text,
  action,
  destructive = true,
  cancels = false,
  onConfirm,
}: {
  title: string;
  text?: string | undefined;
  action: string;
  destructive?: boolean;
  /** `action` cancels something. */
  cancels?: boolean;
  onConfirm: () => void;
}) {
  Alert.alert(title, text, [
    { text: i18n.t(cancels ? "mobile.common.back" : "common.cancel"), style: "cancel" },
    { text: action, style: destructive ? "destructive" : "default", onPress: onConfirm },
  ]);
}
