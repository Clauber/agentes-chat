import { type Issue, useIssue, useIssueAction } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, StyleSheet, TextInput, type TextInputInstance, View } from "react-native";
import { KeyboardAvoidingView, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { confirmAction, EmptyState, Locked, SCREEN_X, SkeletonList, systemText, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { LoadFailed } from "../shared/FirstUse";
import { useHoldScreen } from "../shared/hold-screen";
import { useColors, useOrgId } from "../shared/hooks";
import { goBack, PushedHeader, successHaptic, tapHaptic } from "../shared/parts";
import { MarkdownBar, type Sel } from "../wiki/MarkdownBar";

/**
 * A task's description, written as the wiki's pages are on the phone: its Markdown with the bar over the keys
 * (negrito, itálico, título, lista, tarefa, código), Salvar on the right. Leaving with changes asks first.
 */
export function IssueDescriptionScreen({ number }: { number: number }) {
  const orgId = useOrgId();
  const issue = useIssue(orgId, number);
  const { t } = useTranslation();
  if (!issue.data) {
    return (
      <View style={styles.fill}>
        <PushedHeader title={t("issues.description")} />
        {isGone(issue.error) ? (
          <EmptyState size="page" icon="issue" title={t("issues.notFound")} />
        ) : issue.isError ? (
          <LoadFailed error={issue.error} onRetry={() => void issue.refetch()} />
        ) : (
          <SkeletonList rows={3} />
        )}
      </View>
    );
  }
  return <Writer issue={issue.data} />;
}

function Writer({ issue: i }: { issue: Issue }) {
  const { t } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const action = useIssueAction(orgId);
  const toast = useToast();
  const failed = useFailed();
  const insets = useSafeAreaInsets();
  const keyboard = useReanimatedKeyboardAnimation();
  const homeRoom = useAnimatedStyle(() => ({ height: insets.bottom * (1 - keyboard.progress.get()) }));
  const [body, setBody] = useState(i.description);
  const [sel, setSel] = useState<Sel>({ start: body.length, end: body.length });
  const [pending, setPending] = useState<Sel | null>(null);
  const leaving = useRef(false);
  const input = useRef<TextInputInstance>(null);
  const dirty = body.trim() !== i.description.trim();

  useHoldScreen(dirty && !action.isPending, ({ repeat }) => {
    if (leaving.current) return repeat();
    confirmAction({
      title: t("mobile.wiki.discardTitle"),
      text: t("mobile.wiki.discardText"),
      action: t("mobile.wiki.discard"),
      onConfirm: () => {
        leaving.current = true;
        repeat();
      },
    });
  });

  const apply = (r: { text: string; start: number; end: number }) => {
    tapHaptic();
    setBody(r.text);
    setSel({ start: r.start, end: r.end });
    setPending({ start: r.start, end: r.end });
    input.current?.focus();
  };
  const save = () => {
    Keyboard.dismiss();
    action.mutate(
      { type: "update", id: i.id, patch: { description: body.trim() } },
      {
        onSuccess: () => {
          leaving.current = true;
          successHaptic();
          toast({ title: t("common.saved") });
          goBack();
        },
        onError: failed,
      },
    );
  };

  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <PushedHeader
        title={t("issues.description")}
        action={{ label: t("common.save"), onPress: save, disabled: action.isPending || !dirty }}
      />
      <KeyboardAvoidingView behavior="padding" automaticOffset style={styles.fill}>
        <Locked when={action.isPending} style={styles.fill}>
          <TextInput
            ref={input}
            value={body}
            onChangeText={setBody}
            onSelectionChange={(e) => {
              setSel(e.nativeEvent.selection);
              if (pending) setPending(null);
            }}
            {...(pending ? { selection: pending } : {})}
            multiline
            maxLength={FIELD_LIMITS.issueDescription}
            textAlignVertical="top"
            autoCapitalize="sentences"
            placeholder={t("issues.form.descriptionPlaceholder")}
            placeholderTextColor={c.faint}
            accessibilityLabel={t("issues.description")}
            style={[styles.source, { color: c.ink2 }]}
          />
        </Locked>
        <Locked when={action.isPending}>
          <MarkdownBar body={body} sel={sel} apply={apply} link={false} />
        </Locked>
        <Animated.View style={homeRoom} />
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  source: { ...systemText("body"), flex: 1, paddingHorizontal: SCREEN_X, paddingTop: 12 },
});
