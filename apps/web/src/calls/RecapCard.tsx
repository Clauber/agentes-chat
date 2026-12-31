import { type CallRecapCard, type CallRecapItem, type Message, useAiStatus } from "@agenteschat/client";
import { recapWhy } from "@agenteschat/client/lib/call-ai";
import {
  agentCallOf,
  recapJoined,
  recapPeople,
  recapRowsShown,
  recapStateOf,
  recapSteps,
  recapStepsLeft,
  recordingLength,
} from "@agenteschat/client/lib/call-card";
import { dueLabel } from "@agenteschat/client/lib/format";
import { aiStateOf } from "@agenteschat/client/lib/no-ai";
import { can } from "@agenteschat/client/lib/permissions";
import { AvatarStack, Button, Card, CardHeader, PixelSpinner } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { type ReactNode, Suspense, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActorAvatar, ActorWho } from "@/components/AgentAvatar";
import { useMaybeArtifactViewer } from "@/components/artifacts/viewer-context";
import { useConnectAi } from "@/components/connect-ai-context";
import { useInPlace } from "@/components/InPlace";
import { MeetingGoogleOffer } from "@/components/MeetingGoogle";
import { useOrg } from "@/components/org-context";
import { RequestMore } from "@/components/RequestCard";
import { useDirectory } from "@/hooks/useDirectory";
import { lazyDialog } from "@/lib/lazy-dialog";
import { inPlaceClick } from "@/lib/navigate";
import { DontCall } from "./MissedCall";

const RecapDialog = lazyDialog(() => import("./RecapDialog").then((m) => m.RecapDialog));
const RecapTasksDialog = lazyDialog(() => import("./RecapTasksDialog").then((m) => m.RecapTasksDialog));

const minutesOf = (card: CallRecapCard) => Math.max(1, Math.round(card.durationMs / 60_000));
/** Faces the recap's head shows before "+N". */
const RECAP_FACES = 6;

/** Whose an action item is: one of the call's, or somebody an outside meeting showed by name. */
function whoseItem(card: CallRecapCard, { owner, ownerName }: CallRecapItem) {
  const seated = owner && card.participants.find((p) => p.kind === owner.kind && p.id === owner.id);
  if (owner) return { type: owner.kind, id: owner.id, name: seated?.name ?? "" };
  if (!ownerName) return null;
  const pictured = recapPeople(card).find((p) => p.kind === "person" && p.name === ownerName);
  return { type: "person" as const, id: pictured?.id ?? "", name: ownerName };
}

/** The task an action item became, opened over the conversation. */
function TaskLink({ number }: { number: number }) {
  const { org } = useOrg();
  const inPlace = useInPlace();
  return (
    <Link
      to="/org/$orgId/issues/$number"
      params={{ orgId: org.id, number: String(number) }}
      className="ac-link call-recap__num"
      onClick={inPlace ? (e) => inPlaceClick(e, () => inPlace.issue(number)) : undefined}
    >
      {`#${number}`}
    </Link>
  );
}

/** An action item, one row: the task it became and what, by when, and whose in the column at the rows' end. */
function ActionItem({ card, item }: { card: CallRecapCard; item: CallRecapItem }) {
  const { t, i18n } = useTranslation();
  const who = whoseItem(card, item);
  return (
    <li className="ac-itemrow">
      <span className="ac-itemrow__text">
        {item.taskNumber !== null && <TaskLink number={item.taskNumber} />}
        {item.text}
        {item.due && (
          <span className="call-recap__due">{t("callRecap.due", { date: dueLabel(t, i18n.language, item.due) })}</span>
        )}
      </span>
      {who && (
        <span className="ac-itemrow__by" title={who.name}>
          <ActorWho actor={who} name={who.name} />
        </span>
      )}
    </li>
  );
}

/** A list of the recap under its heading: whole where it is read (`whole`), its first rows on the card. */
function RecapList({ title, rows, whole }: { title: string; rows: ReactNode[]; whole: boolean }) {
  const { t } = useTranslation();
  const [presses, setPresses] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  if (rows.length === 0) return null;
  const shown = whole ? rows.length : recapRowsShown(rows.length, presses);
  const hidden = rows.length - shown;
  const more = hidden > 0 ? t("format.andMore", { count: hidden }) : t("folded.less");
  return (
    <section className="call-recap__sec">
      <h3 ref={heading} className="ac-grouphead">
        {title}
      </h3>
      <ul className="ac-itemlist">{rows.slice(0, shown)}</ul>
      {!whole && recapRowsShown(rows.length, 0) < rows.length && (
        <RequestMore
          open={hidden === 0}
          name={`${title}: ${more}`}
          onClick={() => {
            setPresses(hidden > 0 ? presses + 1 : 0);
            // Its rows close above the button: what is left of the list stays in sight.
            if (hidden === 0) heading.current?.scrollIntoView({ block: "nearest" });
          }}
        >
          {more}
        </RequestMore>
      )}
    </section>
  );
}

/** Who was in the call, overlapping: at the head's end on a wide card, under the title on a narrow one. */
function RecapFaces({ card }: { card: CallRecapCard }) {
  const people = recapPeople(card);
  const shown = people.slice(0, RECAP_FACES);
  const more = people.length - shown.length;
  return (
    <AvatarStack className="call-recap__faces" title={people.map((p) => p.name).join(", ")}>
      {shown.map((p) => (
        <ActorAvatar
          key={`${p.kind}:${p.id}:${p.name}`}
          actor={{ type: p.kind, id: p.id ?? "" }}
          name={p.name}
          size="xs"
        />
      ))}
      {more > 0 && <span className="ac-avatar-stack__more">+{more}</span>}
    </AvatarStack>
  );
}

/** The call's recordings, one line each ("Recorded · 32 minutes", "Recorded · 22 seconds"), Watch opening the video in the viewer. */
function RecapRecordings({ card }: { card: CallRecapCard }) {
  const { t } = useTranslation();
  const viewer = useMaybeArtifactViewer();
  const saved = (card.recordings ?? []).filter((r) => r.artifactId);
  if (saved.length === 0) return null;
  return (
    <ul className="call-recap__recordings">
      {saved.map((r) => {
        const length = recordingLength(r.durationMs ?? 0);
        return (
          <li key={r.recordingId} className="call-recap__recording">
            <span>{[t("callRecap.recorded"), t(`callRecap.${length.unit}`, { count: length.count })].join(" · ")}</span>
            {viewer && r.artifactId && (
              <Button size="sm" variant="ghost" icon="play" onClick={() => r.artifactId && viewer.open(r.artifactId)}>
                {t("callRecap.watch")}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Its action items and decisions: `whole` in the opened recap, the first of each on the card. */
function RecapBody({ card, whole = false }: { card: CallRecapCard; whole?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <RecapList
        title={t("callRecap.actionItems")}
        whole={whole}
        rows={recapSteps(card).map((item) => <ActionItem key={item.id} card={card} item={item} />)}
      />
      <RecapList
        title={t("callRecap.decisions")}
        whole={whole}
        rows={card.decisions.map((d) => (
          <li key={d} className="ac-itemrow">
            <span className="ac-itemrow__text">{d}</span>
          </li>
        ))}
      />
    </>
  );
}

/**
 * A call's recap in its conversation (ADR 0297): there the moment the call ends, writing, then the first action items
 * with their owners, then the first decisions; Create tasks opens the choice of which become tasks, for who may write
 * here, until every one has its own; Open the recap shows it whole, with the summary and the transcript. A recap that
 * couldn't be written says why, with an AI to connect while that is what it lacks, and opens on the transcript. Posted
 * with no sender, its `time` leads its facts.
 */
export function RecapCard({
  message,
  card,
  time,
}: {
  message: Pick<Message, "id" | "channelId" | "meta">;
  card: CallRecapCard;
  time?: string;
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const agent = useDirectory(org.id).agentById.get(card.ai?.agentId ?? "");
  const connect = useConnectAi();
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const state = recapStateOf(card);
  const status = useAiStatus(org.id, card.ai?.code === "no_ai").data;
  const thinks = aiStateOf(status, card.ai?.agentId ?? "");
  const why = state === "failed" ? recapWhy(t, card, agent, me.user.id, org, thinks) : null;
  const called = agentCallOf(message.meta, me.user.id);
  const joined = recapJoined(card);
  const makes = can(org, "post") && recapStepsLeft(card).length > 0;
  const facts = [
    ...(time ? [time] : []),
    ...(card.outside ? [t("callMeeting.outside")] : []),
    t("callRecap.minutes", { count: minutesOf(card) }),
    ...(joined > 0 ? [t("callRecap.joined", { count: joined })] : []),
  ].join(" · ");
  return (
    <Card className="call-recap" aria-label={t("callRecap.open")}>
      <CardHeader
        icon={"volume"}
        title={card.title ? t("callRecap.title", { title: card.title }) : t("callRecap.titleDm")}
        subtitle={facts}
        action={recapPeople(card).length > 0 && <RecapFaces card={card} />}
      />
      {state === "writing" ? (
        <p className="call-recap__state ac-iconline" role="status">
          <PixelSpinner size={14} />
          <span>{t("callRecap.writing")}</span>
        </p>
      ) : why ? (
        <p className="call-recap__state" role="status">
          {why.text}
        </p>
      ) : (
        <RecapBody card={card} />
      )}
      <RecapRecordings card={card} />
      <MeetingGoogleOffer card={card} />
      {/* What "Don't call me for this" is about. */}
      {called?.reason && <p className="call-recap__state">{called.reason}</p>}
      <div className="ac-acts">
        {makes && (
          <Button size="sm" icon="issues" onClick={() => setChoosing(true)}>
            {t(
              card.actionItems.some((item) => item.taskNumber !== null) ? "callRecap.makeMore" : "callRecap.makeTasks",
            )}
          </Button>
        )}
        {why?.connect && connect && agent && (
          <Button size="sm" onClick={() => connect.open({ agentId: agent.id })}>
            {t("connectAi.title.any")}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={state === "writing"} onClick={() => setOpen(true)}>
          {state === "failed" ? t("callRecap.readTranscript") : t("callRecap.open")}
        </Button>
        <DontCall message={message} />
      </div>
      {choosing && (
        <Suspense fallback={null}>
          <RecapTasksDialog card={card} message={message} onClose={() => setChoosing(false)} />
        </Suspense>
      )}
      {open && (
        <Suspense fallback={null}>
          <RecapDialog
            card={card}
            open={open}
            onOpenChange={setOpen}
            first={state === "failed" ? "transcript" : "recap"}
          >
            <RecapBody card={card} whole />
          </RecapDialog>
        </Suspense>
      )}
    </Card>
  );
}
