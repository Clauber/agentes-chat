import type { ReactElement } from "react";
import { StyleSheet, View } from "react-native";
import { Button, EventPillAction, EventPillResult, EventPillText, type IconName, Text } from "@/ui";
import { BUTTON_SIZES } from "@/ui/Button";
import { SPACE } from "@/ui/rhythm";
import { AskWaiting } from "../chat/asks";

/**
 * One offer as a waiting pill, before and after it is taken, as the web's `OfferPill`: its title, the action (tinted)
 * for who may take it, the agent's why and the detail (an address, names) under it, then, for who may not, who may and
 * `ask` (one tap to ask them). `done`, a check follows the title and what asked for it goes while its room stays, so
 * nothing under it moves.
 */
export function OfferShell({
  icon,
  logo,
  title,
  why,
  detail,
  done,
  pending,
  action,
  onAction,
  loading,
  blocked,
  ask,
}: {
  icon: IconName;
  /** The logo of what it connects, 14 pt, in place of `icon`. */
  logo?: ReactElement | false;
  title: string;
  why: string;
  detail?: string;
  /** How it ended in a word or two ("Connected"), from live data. */
  done: string | false | null | undefined;
  /** Taken and on its way ("Downloading the voice model"): these words where what asked for it was. */
  pending?: string | false;
  /** For who may take it; `null` for who may not. */
  action: string | null;
  onAction: () => void;
  /** The action is on its way: its button waits. */
  loading?: boolean;
  /** For who may not take it: who may. */
  blocked: string;
  ask?: { label: string; onPress: () => void; disabled: boolean; loading: boolean };
}) {
  const who = action === null && (pending || blocked || ask);
  return (
    <AskWaiting
      forMe={action !== null && !done && !pending}
      mark={logo || icon}
      words={title}
      done={action === null && done ? done : undefined}
      actions={
        action === null ? null : done || pending ? (
          <EventPillResult key="done" words={done || pending || ""} over={action} pending={!done} />
        ) : (
          <EventPillAction key="act" primary label={action} onPress={onAction} loading={loading} />
        )
      }
      below={
        <>
          {why || detail ? (
            <EventPillText>
              {why ? <Text variant="footnote">{why}</Text> : null}
              {detail ? (
                <Text variant="footnote" tone="muted">
                  {detail}
                </Text>
              ) : null}
            </EventPillText>
          ) : null}
          {who ? (
            <View
              collapsable={false}
              style={[styles.who, ask ? styles.withAsk : null, done ? styles.held : null]}
              aria-hidden={Boolean(done)}
              pointerEvents={done ? "none" : "auto"}
            >
              {pending || blocked ? (
                <Text variant="footnote" tone="muted" style={styles.words}>
                  {pending || blocked}
                </Text>
              ) : null}
              {ask && !pending ? (
                <Button
                  variant="text"
                  size="sm"
                  label={ask.label}
                  onPress={ask.onPress}
                  disabled={ask.disabled}
                  loading={ask.loading}
                />
              ) : null}
            </View>
          ) : null}
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  who: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE[4] },
  withAsk: { minHeight: BUTTON_SIZES.sm.height },
  words: { flexShrink: 1 },
  held: { opacity: 0 },
});
