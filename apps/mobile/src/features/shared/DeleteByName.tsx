import { errorText } from "@agenteschat/client/lib/errors";
import { matchesName } from "@agenteschat/client/lib/text";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, GroupedFooter, GroupedHeader, GroupedList, GroupedTextField } from "@/ui";
import { Lead, SettingsPage } from "../settings/parts";

/**
 * Deleting an agent or a channel for good, as the web's dialogs: what goes and what stays, its name typed to confirm,
 * then the button that deletes it.
 */
export function DeleteByName({
  title,
  help,
  also,
  typeName,
  name,
  action,
  remove,
  onConfirm,
}: {
  title: string;
  help: string;
  /** A second line of what goes with it. */
  also?: string;
  /** What to type, over the field. */
  typeName: string;
  name: string;
  action: string;
  /** The write that deletes it. */
  remove: { isPending: boolean; error: unknown; reset: () => void };
  onConfirm: (typed: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [typed, setTyped] = useState("");
  // A channel's may be typed with its "#", as it is read. An agent's own name may start with one.
  const named = matchesName(typed, name) || matchesName(typed.replace(/^#/, ""), name);
  const ready = named && !remove.isPending;
  const confirm = () => {
    if (ready) onConfirm(typed);
  };
  return (
    <SettingsPage
      title={title}
      locked={remove.isPending}
      // In the danger color, over the keyboard while the name is typed.
      bottom={
        <Button
          variant="secondary"
          danger
          wide
          label={action}
          disabled={!ready}
          loading={remove.isPending}
          onPress={confirm}
        />
      }
    >
      <Lead>{help}</Lead>
      {also ? <Lead>{also}</Lead> : null}
      {/* What to type stays in sight over the field (a placeholder went as the first letter came), the name in it. */}
      <GroupedHeader>{typeName}</GroupedHeader>
      <GroupedList>
        <GroupedTextField
          headed
          label={typeName}
          value={typed}
          onChangeText={(v) => {
            setTyped(v);
            remove.reset();
          }}
          placeholder={name}
          maxLength={100}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={confirm}
        />
      </GroupedList>
      {remove.error ? <GroupedFooter wrong>{errorText(t, remove.error, i18n.language)}</GroupedFooter> : null}
    </SettingsPage>
  );
}
