import { type Issue, useAiStatus, useIssueAction } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { keepUnits, relativeTime } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { isOpen, taskSteps } from "@agenteschat/client/lib/issues";
import { aiStateOf } from "@agenteschat/client/lib/no-ai";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import {
  Button,
  CARD_PAD,
  LineIcon,
  PixelOrbit,
  Pressable,
  SCREEN_X,
  slopOf,
  Text,
  useReducedMotion,
  useToast,
} from "@/ui";
import { AMONG_OTHERS } from "@/ui/entrances";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { openConnectAi } from "../ai/NoAiCard";
import { Face } from "../shared/Face";
import { useColors, useDirectory, useNow, useOrgId } from "../shared/hooks";
import { agentLook } from "../shared/logic";
import { useSurface } from "../shared/parts";
import { issueState, minutesSince, workLines } from "./logic";
import { useStepText } from "./parts";

/** What the task's agent is about now: one soft card, the agent's face and name at its head. */
function WorkFrame({ head, children }: { head: ReactNode; children?: ReactNode }) {
  const surface = useSurface();
  return (
    <View style={[styles.card, surface]}>
      <View style={styles.head}>{head}</View>
      {children}
    </View>
  );
}

/** The agent's face on the first line of the head's words, however many they take. */
const HeadFace = ({ children }: { children: ReactNode }) => (
  <LineIcon variant="cardTitle" size={FACE}>
    {children}
  </LineIcon>
);

/** The agent's work: its live steps (an orbit on the current one), what it waits for, or that it stopped. */
export function WorkCard({ issue: i }: { issue: Issue }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const dir = useDirectory();
  const now = useNow(30_000);
  const stepText = useStepText();
  const orgId = useOrgId();
  const action = useIssueAction(orgId);
  const toast = useToast();
  const ai = useAiStatus(orgId);
  const reduced = useReducedMotion();
  const w = i.work;
  if (!w || !isOpen(i)) return null;
  // Stopped because the agent has nothing to think with: say so, and the way out is connecting one.
  const noAi = aiStateOf(ai.data, w.agentId) === "no_ai";
  const agent = dir.agentById.get(w.agentId);
  const name = agent?.name ?? "";
  const color = agentLook(agent).color;
  const state = issueState(i);
  const mins = minutesSince(w.since, now);
  const sub =
    state === "stalled"
      ? t("mobile.issues.stalledSince", { when: relativeTime(t, i18n.language, w.since) })
      : state === "waiting"
        ? t("mobile.issues.waitsYou")
        : mins < 1
          ? t("mobile.issues.justStarted")
          : keepUnits(t("mobile.issues.workingFor", { count: mins }));
  // What a person reads: never an engine-only step (the silent `pass`), nor the task's own number.
  const steps = taskSteps(w.steps, i.number);
  const last = steps.at(-1);
  const lines = workLines(t, steps, state === "running", i18n.language);
  const why = noAi ? t("noAi.agent", agentGrammar(name)) : w.reason ? t(`issues.work.reason.${w.reason}`) : null;
  return (
    <WorkFrame
      head={
        <>
          <HeadFace>
            <Face
              who={{ type: "agent", id: w.agentId }}
              size={FACE}
              mode={state === "running" ? "run" : state === "stalled" ? "rest" : "idle"}
            />
          </HeadFace>
          <Text variant="cardTitle" style={[styles.grow, styles.name]}>
            {name}
            <Text variant="small" tone={state === "waiting" ? "ink" : "muted"} style={styles.state}>
              {`\u2002${sub}`}
            </Text>
          </Text>
        </>
      }
    >
      {state === "stalled" ? (
        <>
          {last ? (
            <Text variant="small" tone="muted">
              {t("issues.work.lastStep", { step: stepText(last) })}
            </Text>
          ) : null}
          {why ? (
            <Text variant="small" tone="muted">
              {why}
            </Text>
          ) : null}
          <View style={styles.acts}>
            {noAi ? (
              <Button
                variant="primary"
                size="sm"
                label={t("mobile.ai.connect")}
                onPress={() => openConnectAi({ agentId: w.agentId })}
              />
            ) : (
              <Button
                variant="primary"
                size="sm"
                label={t("issues.work.continue")}
                disabled={action.isPending}
                onPress={() =>
                  action.mutate(
                    { type: "ask", id: i.id, agentId: w.agentId },
                    {
                      onSuccess: () =>
                        toast({ title: t("issues.work.resumed", agentGrammar(name)), agentId: w.agentId }),
                      onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
                    },
                  )
                }
              />
            )}
          </View>
        </>
      ) : lines.length > 0 ? (
        <View style={styles.steps}>
          {/* A step the agent takes while the person watches fades in; the ones already there don't. */}
          <LayoutAnimationConfig skipEntering>
            {lines.map((l) => (
              <Animated.View key={l.key} {...(reduced ? {} : AMONG_OTHERS)} style={styles.step}>
                {/* On the step's first line, in one column as wide as the face over it. */}
                <View style={styles.mark}>
                  {l.going ? (
                    <LineIcon variant="small" size={12} mark>
                      <PixelOrbit color={color} size={12} />
                    </LineIcon>
                  ) : (
                    <LineIcon
                      variant="small"
                      name={l.step.outcome === "refused" ? "x" : "check"}
                      size={14}
                      color={c.muted}
                    />
                  )}
                </View>
                <Text variant="small" tone={l.last ? "ink2" : "muted"} style={styles.grow}>
                  {l.text}
                </Text>
              </Animated.View>
            ))}
          </LayoutAnimationConfig>
        </View>
      ) : state === "running" ? (
        <Text variant="small" tone="muted">
          {t("issues.work.starting")}
        </Text>
      ) : null}
    </WorkFrame>
  );
}

/**
 * A task waiting on another ("Depois de") that nobody started yet: its first agent starts when that one is done, with
 * Começar agora and Tirar a ordem, as on the web.
 */
export function WaitingCard({ issue: i }: { issue: Issue }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const orgId = useOrgId();
  const action = useIssueAction(orgId);
  const toast = useToast();
  const after = i.after;
  const agent = i.assignees.find((a) => a.type === "agent");
  if (!after || after.status === "done" || !agent || i.status !== "todo" || i.work || i.backgroundWork) return null;
  const name = dir.nameOf(agent);
  const failed = (error: unknown) => toast({ title: errorText(t, error), icon: "x" });
  return (
    <WorkFrame
      head={
        <>
          <HeadFace>
            <Face who={agent} size={FACE} mode="idle" />
          </HeadFace>
          <Text variant="cardTitle" style={styles.grow}>
            {t("issues.after.waits", { ...agentGrammar(name), number: after.number })}
          </Text>
        </>
      }
    >
      <Pressable accessibilityRole="link" hitSlop={slopOf(20)} onPress={() => router.push(`/issues/${after.number}`)}>
        <Text variant="small" tone="muted">
          {`#${after.number}${after.title ? ` ${after.title}` : ""} · ${t(`issues.statusLower.${after.status}`)}`}
        </Text>
      </Pressable>
      <View style={styles.acts}>
        <Button
          variant="primary"
          size="sm"
          label={t("issues.after.startNow")}
          disabled={action.isPending}
          onPress={() => action.mutate({ type: "ask", id: i.id, agentId: agent.id }, { onError: failed })}
        />
        <Button
          variant="secondary"
          size="sm"
          label={t("issues.after.clear")}
          disabled={action.isPending}
          onPress={() =>
            action.mutate({ type: "update", id: i.id, patch: { afterIssueId: null } }, { onError: failed })
          }
        />
      </View>
    </WorkFrame>
  );
}

const FACE = 24;
const styles = StyleSheet.create({
  card: { marginHorizontal: SCREEN_X, marginTop: SPACE[4], padding: CARD_PAD, gap: SPACE[2] },
  head: { flexDirection: "row", alignItems: "flex-start", gap: SPACE[2] },
  name: { fontWeight: "600" },
  state: { fontWeight: "400" },
  grow: { flex: 1, minWidth: 0 },
  acts: { flexDirection: "row", flexWrap: "wrap", gap: SPACE[2], marginTop: SPACE[1] },
  steps: { gap: SPACE[2] },
  step: { flexDirection: "row", alignItems: "flex-start", gap: SPACE[2] },
  mark: { width: FACE, alignItems: "center" },
});
