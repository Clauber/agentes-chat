import { type AppNotification, type Approval, type useNotificationAction, useRoutineAction } from "@agenteschat/client";
import { approvalOriginWords } from "@agenteschat/client/lib/approval-origin";
import { approvalDoing } from "@agenteschat/client/lib/approval-words";
import { computerOutageLine, isComputerOutage } from "@agenteschat/client/lib/computer-outage";
import { restrictionLine } from "@agenteschat/client/lib/errors";
import { mediaWord } from "@agenteschat/client/lib/media";
import { latestText } from "@agenteschat/client/lib/message-body";
import { isCardAsk, workspaceHeadline } from "@agenteschat/client/lib/notifications";
import { usageLimitLine } from "@agenteschat/client/lib/person-usage";
import { planNearLimitLine } from "@agenteschat/client/lib/plan-usage";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, ListRow, ProviderLogo, SwipeRow, useToast } from "@/ui";
import { useRowSize } from "@/ui/RoomyPage";
import { SPACE } from "@/ui/rhythm";
import { TalkRequestActions } from "../chat/TalkAsks";
import { deviceNoticeOf, isDeviceNotice } from "../devices/logic";
import { DeviceNoticeActions } from "../devices/notices";
import { type AppHref, notificationWebPath } from "../links/logic";
import { ChangeRequestCard } from "../right-hand/SettingsCard";
import { AdminAskAdd } from "../shared/AdminAsk";
import { Face } from "../shared/Face";
import { GroupFace } from "../shared/GroupFace";
import { useColors, useErrorToast, useOrgId, useWhen } from "../shared/hooks";
import { Tile } from "../shared/parts";
import { UsageLimitActions } from "../usage/people";
import { afterName, approvalDoingLine, emojisOf, noticeIcon, placeOf, type SayWords, subtitleOf } from "./logic";
import { useNoticeTitle } from "./noticeTitle";
import { openActivityLink } from "./open-link";

/**
 * One item, in Conversas' row: the faces, who did what (the names bold) and when, the snippet and where; a dot under the
 * time while unread. Swipe right to mark read or unread, left for "Feito"; tapping opens where it happened.
 */
export const ActivityRow = memo(function ActivityRow({
  item: n,
  approval,
  divider,
  href,
  busy,
  act,
  warm,
  clock = false,
}: {
  item: AppNotification;
  /** An approval row's request, when it is known: the row says what the agent wants to do (ADR 0273). */
  approval?: Approval | undefined;
  divider: boolean;
  /**
   * Where a tap opens (`notificationHref`): a routine's trouble opens the routine; the computer being ready, Connect an
   * AI while no agent has one.
   */
  href: AppHref | null;
  /** "Clear all" or its undo is under way: the row doesn't swipe. */
  busy: boolean;
  /** The screen's read and done (`useNotificationAction`). */
  act: NotificationAct;
  /** Asks for what `href` opens as the finger lands (`useWarm`, the screen's one). */
  warm: (href: string | null) => void;
  /** Its section's header says its day ("Ontem"): the time alone, as the web's inbox. */
  clock?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const c = useColors();
  const size = useRowSize();
  const when = useWhen();
  const toast = useToast();
  const refused = useErrorToast();
  // No screen of its own here (the workspace's billing hold): the page its web path opens, so a tap is never a dead end.
  const web = href ? null : notificationWebPath(n, orgId);
  const unread = n.readAt === null;

  // Who did what, as the island says it too; a restriction or several agents' failures go under it.
  const { parts, names, title, restriction, failed } = useNoticeTitle(n);
  // Coded words in the person's language: why a routine paused or failed, who asked for an approval.
  const say: SayWords = (w, otherwise = "") => {
    const tt = t as unknown as (key: string, options?: Record<string, unknown>) => string;
    return tt(w.key, { ...w.values, defaultValue: w.fallback ? tt(w.fallback) : otherwise });
  };
  // An approval whose request is known says what the agent wants to do: "Ada" over "Wants to update …" (ADR 0273),
  // and under it who asked while nobody watched, then the agent's why (as the web's row).
  const wants = approval ? approvalDoingLine(t, names, approvalDoing(t, approval, i18n.language), i18n.language) : null;
  const origin = wants ? approvalOriginWords({ origin: n.latest.origin }) : null;
  // A GIF or a sticker with no words says which (ADR 0091).
  const line = wants
    ? [origin ? say(origin) : "", n.latest.text ?? ""].filter(Boolean).join(" · ")
    : subtitleOf(
        n,
        say,
        (kind) => mediaWord(t, kind),
        (l) => latestText(t, l),
        i18n.language,
      );
  const sub = restriction
    ? restrictionLine(t, restriction.code, restriction.facts)
    : isComputerOutage(n)
      ? [placeOf(n), computerOutageLine(t, n, i18n.language)].filter(Boolean).join(" · ")
      : n.kind === "usage_limit"
        ? usageLimitLine(t, n)
        : n.kind === "plan_near_limit"
          ? (planNearLimitLine(t, i18n.language, n.latest) ?? "")
          : // What the right hand found (ADR 0177 §1) is the title itself: nothing under it says it again.
            n.kind === "team_watch" || n.kind === "budget_paused" || n.kind === "department_budget"
            ? ""
            : failed
              ? failed.sub
              : // Where first, then the words, as the web inbox ("#canal · snippet"). A widget's or routine's name is
                // often its line too: said once ("Assinaturas hoje", not twice).
                [emojisOf(n).join(" "), [...new Set([placeOf(n), line].filter(Boolean))].join(" · ")]
                  .filter(Boolean)
                  .join(" ");
  const time = clock ? when.time(n.updatedAt) : when.short(n.updatedAt);
  // As Conversas' rows: line 1 who (the names alone, one line, the time on their baseline), line 2 what they did and
  // where. A sentence that doesn't open with the names (or has none) is line 1 itself, on one line too.
  const [lead = "", did = ""] = parts;
  const said = !failed && !restriction && parts.length === 2 && names ? afterName(lead, did, i18n.language) : "";
  const action = wants ? wants.action : said;
  const byNames = action !== "";
  const second = byNames ? [action, sub].filter(Boolean).join(" · ") : sub;

  // The swipe taps on its own (SwipeRow); VoiceOver's actions call these too.
  const toggleRead = () => {
    if (!busy) void act({ type: "read", item: n, read: unread }).catch(refused);
  };
  // In "Feitas" the same swipe moves it back to the inbox. Marked done, a toast offers the way back for a moment.
  const isDone = Boolean(n.doneAt);
  const done = () => {
    if (busy) return;
    void act({ type: "done", item: n, done: !isDone }).catch(refused);
    if (!isDone)
      toast({
        title: t("mobile.activity.doneToast"),
        subtitle: title,
        action: {
          label: t("mobile.activity.undo"),
          onPress: () => void act({ type: "done", item: n, done: false }).catch(refused),
        },
      });
  };
  const doneLabel = isDone ? t("mobile.activity.restore") : t("mobile.activity.done");
  const open = () => {
    if (unread) void act({ type: "read", item: n, read: true }).catch(() => {});
    openActivityLink(href, web);
  };
  const faces = n.actors.slice(0, n.count > 1 ? 2 : 1);
  const leading =
    n.kind === "plan_near_limit" ? (
      <Tile size={size.avatar}>
        <ProviderLogo id={n.latest.provider ?? "claude_code"} size="row" />
      </Tile>
    ) : faces.length === 0 ? (
      <Tile icon={noticeIcon(n)} size={size.avatar} />
    ) : faces.length === 1 ? (
      <Face who={faceOf(faces[0])} size={size.avatar} live={false} />
    ) : (
      // Two who did it: the pair as a group's face is drawn, the second over the first.
      <GroupFace
        agentIds={faces.filter((a) => a.type === "agent").map((a) => a.id)}
        personIds={faces.filter((a) => a.type !== "agent").map((a) => a.id)}
        size={size.avatar}
      />
    );
  // What is decided right under a row starts at the row's words, not under its face.
  const change = [styles.change, { paddingLeft: size.inset, paddingRight: size.side }];
  const a11y = [wants?.whole ?? title, sub, time, unread ? t("mobile.activity.unread") : null]
    .filter(Boolean)
    .join(", ");
  return (
    <View>
      <SwipeRow
        // While "Clear all" or its undo is under way, a row doesn't swipe.
        left={
          busy
            ? undefined
            : {
                label: unread ? t("mobile.activity.markRead") : t("mobile.activity.markUnread"),
                word: unread ? t("mobile.chats.swipe.read") : t("mobile.chats.swipe.unread"),
                icon: unread ? "read" : "unread",
                onAction: toggleRead,
              }
        }
        right={
          busy
            ? undefined
            : {
                label: doneLabel,
                ...(isDone ? { word: t("mobile.chats.swipe.restore") } : {}),
                icon: isDone ? "undo" : "archive",
                onAction: done,
              }
        }
      >
        <View style={{ backgroundColor: c.bg }}>
          <ListRow
            onPress={open}
            onTouchStart={href ? () => warm(href) : undefined}
            accessibilityRole="button"
            accessibilityLabel={a11y}
            accessibilityActions={[
              { name: "read", label: unread ? t("mobile.activity.markRead") : t("mobile.activity.markUnread") },
              { name: "done", label: doneLabel },
            ]}
            onAccessibilityAction={(e) => (e.nativeEvent.actionName === "read" ? toggleRead() : done())}
            dot={unread}
            unread={unread}
            leading={leading}
            title={byNames ? names : (wants?.title ?? title)}
            // What the workspace itself tells has only its title, whose end says why.
            titleLines={workspaceHeadline(n) || n.kind === "department_budget" ? 0 : 2}
            time={time}
            sub={second || null}
            subLines={restriction ? 0 : undefined}
            divider={divider}
          />
        </View>
      </SwipeRow>
      {/* A change someone sent with "Pedir a um admin" (ADR 0137): decided on its card, here. A team, an app or a skill is
          answered on the card its agent posted, which the row opens. */}
      {n.kind === "change_request" && !isCardAsk(n) ? (
        <View style={change}>
          <ChangeRequestCard n={n} />
        </View>
      ) : null}
      {/* A routine's run failed for good: done now, from here. */}
      {n.kind === "routine_failed" && n.source.routineId && n.source.routineRunId && !n.doneAt ? (
        <View style={change}>
          <RunRoutineAgain routineId={n.source.routineId} runId={n.source.routineRunId} />
        </View>
      ) : null}
      {/* The agent's model left its plan's list: another one chosen from here. */}
      {n.kind === "plan_model_dropped" && href && !n.doneAt ? (
        <View style={change}>
          <Button variant="secondary" size="sm" label={t("mobile.activity.chooseModel")} onPress={open} />
        </View>
      ) : null}
      {/* An agent holds the person's phone: Stop; a computer lends its internet: Turn off. Right here (nothing, and no
          room for it, once it's done). */}
      {deviceActionable(n) ? (
        <View style={change}>
          <DeviceNoticeActions item={n} />
        </View>
      ) : null}
      {/* Someone asks to add an agent to a channel: added right here. */}
      {n.kind === "admin_ask" && n.latest.reason === "channel_agent" && !n.doneAt ? (
        <View style={change}>
          <AdminAskAdd n={n} />
        </View>
      ) : null}
      {/* Someone asks to talk to an agent I look after: decided right here. */}
      {n.kind === "talk_request" && !n.doneAt ? (
        <View style={change}>
          <TalkRequestActions n={n} />
        </View>
      ) : null}
      {/* A person asks for more (ADR 0141): raised or refused right here. */}
      {n.kind === "usage_limit" && n.latest.statusTo === "request" && !n.doneAt ? (
        <View style={change}>
          <UsageLimitActions n={n} />
        </View>
      ) : null}
    </View>
  );
});

/**
 * A notification's read, done and their undo, as the screen hands it to its rows. The promise: the rows share one
 * call, whose own callbacks run for its latest action alone, and for none once the screen is gone.
 */
export type NotificationAct = ReturnType<typeof useNotificationAction>["mutateAsync"];

/** Under a routine's failure: does that failed run's work now, once however many times it is pressed. */
function RunRoutineAgain({ routineId, runId }: { routineId: string; runId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const refused = useErrorToast();
  const action = useRoutineAction(useOrgId());
  return (
    <Button
      variant="secondary"
      size="sm"
      label={t("routines.runNow")}
      loading={action.isPending}
      onPress={() =>
        // By its promise: the notice leaves, and this button with it, before the answer comes.
        action
          .mutateAsync({ type: "runAgain", id: routineId, runId })
          .then(() => toast({ title: t("routines.runningNow"), icon: "check" }), refused)
      }
    />
  );
}

/** Whether a device notice still has its button under the row (`DeviceNoticeActions` draws it only then). */
function deviceActionable(n: AppNotification): boolean {
  if (!isDeviceNotice(n.kind) || n.doneAt) return false;
  const d = deviceNoticeOf(n);
  return (
    (d?.kind === "device.in_use" && Boolean(d.phoneId)) ||
    (d?.kind === "device.internet_shared" && Boolean(d.machineId))
  );
}

const faceOf = (a: AppNotification["actors"][number] | undefined) =>
  a ? { type: a.type === "agent" ? "agent" : "person", id: a.id } : null;

const styles = StyleSheet.create({
  change: { paddingBottom: SPACE[3] },
});
