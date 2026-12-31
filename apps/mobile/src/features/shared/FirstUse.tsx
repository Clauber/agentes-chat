import { errorText, isGone, isRefused } from "@agenteschat/client/lib/errors";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import type { StickerLook, StickerMood } from "@agenteschat/ui/agent/stickers";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrgMaybe } from "@/providers/org";
import { Button, EmptyState, type EmptyStateProps, type IconName } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { type EmptyPlace, firstUseCopy, loadFailure } from "./first-use";
import { useDirectory } from "./hooks";
import { agentLook } from "./logic";

/** Who stands over an empty place when it has no agent of its own: the right hand, else the default look. */
export function useEmptyLook(): StickerLook | true {
  const lodi = rightHandOf(useDirectory().agents);
  return lodi ? agentLook(lodi) : true;
}

/**
 * A load that failed, never drawn as an empty place, a default or an endless wait. `error`: what the request threw, so
 * the line says its cause (offline, refused, gone) in place of "check your connection". `onRetry` asks again for
 * exactly what failed, and isn't offered where asking again gets the same answer (refused, gone). A failed page gets
 * its own space, a row among other useful results stays compact.
 */
export function LoadFailed({
  onRetry,
  error,
  busy = false,
  size,
  title,
}: {
  onRetry: () => void;
  error?: unknown;
  /** The retry is on its way. */
  busy?: boolean;
  size?: EmptyStateProps["size"];
  title?: string;
}) {
  const { t, i18n } = useTranslation();
  const failure = loadFailure(size, error != null);
  const cause = error != null ? errorText(t, error, i18n.language) : failure.subtitle && t(failure.subtitle);
  return (
    <EmptyState
      size={failure.size}
      icon="cloud"
      title={title ?? t(failure.title)}
      {...(cause ? { subtitle: cause } : {})}
      action={
        isRefused(error) || isGone(error) ? undefined : (
          <Button
            variant={failure.variant}
            size="sm"
            wrap
            label={t("mobile.common.retry")}
            loading={busy}
            onPress={onRetry}
          />
        )
      }
    />
  );
}

/** A filtered list still has content behind it. Leave room for the keyboard and one clear way back. */
export function NoResults({
  title,
  subtitle,
  icon = "search",
  size = "panel",
  label,
  onPress,
}: {
  title: string;
  subtitle?: string;
  icon?: IconName;
  size?: "page" | "panel";
  label: string;
  onPress: () => void;
}) {
  return (
    <EmptyState
      size={size}
      icon={icon}
      title={title}
      {...(subtitle ? { subtitle } : {})}
      action={<Button variant="primary" size="sm" wrap label={label} onPress={onPress} />}
    />
  );
}

/** A place's list when the word chosen over it (`PlaceFilters`) keeps nothing. That word is the way back: no button. */
export function NoneHere({ title, subtitle }: { title: string; subtitle?: string }) {
  const look = useEmptyLook();
  return (
    <View style={styles.none}>
      <EmptyState size="panel" agent={look} mood="deal" title={title} {...(subtitle ? { subtitle } : {})} />
    </View>
  );
}

const styles = StyleSheet.create({
  none: { paddingTop: SPACE[6] },
});

/** A search that names nothing: what was typed, and the way to clear it. */
export function NoMatch({ q, onClear }: { q: string; onClear: () => void }) {
  const { t } = useTranslation();
  return <NoResults title={t("common.noMatch", { q: q.trim() })} label={t("filters.clearSearch")} onPress={onClear} />;
}

/**
 * A place with nothing in it yet: the agent, its words, and the first step. With `acts` false the button is gone
 * (the server would refuse it) and the words say who does it.
 */
export function FirstUse({
  place,
  acts,
  label,
  onPress,
  icon,
  busy = false,
  size = "page",
  align,
  look,
  mood,
  copy: words,
}: {
  place: EmptyPlace;
  acts: boolean;
  label?: string | undefined;
  onPress?: (() => void) | undefined;
  /** The button's words stand alone (no icon by default): the button ruler's one primary, at its full 48 height. */
  icon?: IconName;
  busy?: boolean;
  size?: EmptyStateProps["size"];
  /** Among grouped lists: the words on the left, where the groups' headers start (`EmptyState`'s `align`). */
  align?: EmptyStateProps["align"];
  look?: StickerLook;
  mood?: StickerMood;
  /** Words of a side of the place that has its own (as a list's Pessoal tab), in place of the place's. */
  copy?: { title: string; text: string };
}) {
  const { t } = useTranslation();
  const fallback = useEmptyLook();
  // A personal workspace's places speak to one person (ADR 0159).
  const placeCopy = firstUseCopy(place, acts, isPersonal(useOrgMaybe()?.org));
  const copy = words ?? placeCopy;
  return (
    <EmptyState
      size={size}
      {...(align ? { align } : {})}
      agent={look ?? fallback}
      {...(mood ? { mood } : {})}
      title={t(copy.title)}
      subtitle={t(copy.text)}
      {...(acts && label && onPress
        ? {
            action: (
              <Button
                variant="primary"
                size="md"
                {...(icon ? { icon } : {})}
                label={label}
                loading={busy}
                onPress={onPress}
              />
            ),
          }
        : {})}
    />
  );
}
