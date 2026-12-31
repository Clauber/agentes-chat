import { type ReactNode, useState } from "react";
import { StyleSheet } from "react-native";
import { Button, type IconName, Locked, SheetFoot, SheetTitle, Text } from "@/ui";
import { useKeptText } from "./kept-text";
import { overLimit, TextArea, type TextLimit } from "./TextArea";

/**
 * One question in a sheet: a title, a line of help, the text and one button
 * ("O que mudar?", "Novo agente", "Tarefa para o Dev").
 */
export function PromptForm({
  leading,
  title,
  intro,
  placeholder,
  submitLabel,
  icon,
  keep,
  initial = "",
  allowEmpty = false,
  limit,
  children,
  onSubmit,
  confirm,
}: {
  leading?: ReactNode;
  title: string;
  intro?: string;
  placeholder: string;
  submitLabel: string;
  icon?: IconName;
  /** What the words answer (`useKeptText`): flicked away, the sheet opens on them again until they are sent. */
  keep?: string;
  initial?: string;
  allowEmpty?: boolean;
  /** How much the answer holds (the server's own limit): Send waits while it is past it. */
  limit?: TextLimit;
  /** Extra rows between the text and the button (who does it, where). */
  children?: ReactNode;
  /** May return a promise: the button waits for it. `false`: they didn't go, and are kept. */
  onSubmit: (text: string) => unknown;
  /**
   * Words that shouldn't go as they are (`when`): the first press says `message` and offers `instead`, the button then
   * reads `sendLabel` and sends them. Changing the words asks again.
   */
  confirm?: {
    when: (text: string) => boolean;
    message: string;
    sendLabel: string;
    instead?: { label: string; onPress: (text: string) => void };
  };
}) {
  const { text, write, forget } = useKeptText(keep, initial);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<string | null>(null);
  const warned = confirm !== undefined && held === text;
  const submit = async () => {
    if (busy || (!allowEmpty && !text.trim()) || overLimit(text, limit)) return;
    if (confirm && !warned && confirm.when(text.trim())) return setHeld(text);
    setBusy(true);
    try {
      if ((await onSubmit(text.trim())) !== false) forget();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetTitle leading={leading} title={title} />
      {intro ? (
        <Text variant="body" tone="muted">
          {intro}
        </Text>
      ) : null}
      <Locked when={busy} style={styles.fields}>
        <TextArea
          value={text}
          onChangeText={write}
          placeholder={placeholder}
          accessibilityLabel={title}
          autoFocus
          {...(limit ? { limit } : {})}
        />
        {children}
        {warned ? (
          <Text variant="footnote" tone="danger" accessibilityLiveRegion="polite">
            {confirm.message}
          </Text>
        ) : null}
      </Locked>
      <SheetFoot>
        {warned && confirm.instead ? (
          <Button
            variant="primary"
            wide
            label={confirm.instead.label}
            disabled={busy}
            onPress={() => confirm.instead?.onPress(text.trim())}
          />
        ) : null}
        <Button
          variant={warned && confirm.instead ? "secondary" : "primary"}
          wide
          {...(icon && !warned ? { icon } : {})}
          label={warned ? confirm.sendLabel : submitLabel}
          loading={busy}
          disabled={(!allowEmpty && !text.trim()) || overLimit(text, limit)}
          onPress={() => void submit()}
        />
      </SheetFoot>
    </>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 12 },
});
