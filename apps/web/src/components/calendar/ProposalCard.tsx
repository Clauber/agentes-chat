import type { Message } from "@agenteschat/client";
import { useCalendarProposal } from "@agenteschat/client";
import type { CalendarProposalCard } from "@agenteschat/client/lib/action-cards";
import { proposalConfirmedText, proposalConfirmText, proposalDetail } from "@agenteschat/client/lib/calendar";
import { errorText } from "@agenteschat/client/lib/errors";
import { can } from "@agenteschat/client/lib/permissions";
import { Button, EventPillResult } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useActors } from "@/components/actors";
import { useOrg } from "@/components/org-context";
import { RequestCard } from "@/components/RequestCard";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { useProposalPlace } from "./Mark";
import "./proposal.css";

/**
 * An agent's event proposal in its conversation (`propose_event`): the chat's request card, kind `event`, read as every
 * request is (ADR 0273, addendum of 2026-12-14): the event's title, when it is and who goes under it, the agent's note,
 * and the decision. Who asked (or who configures the workspace) confirms it there, which creates the event and invites
 * the people, or asks for another time; anyone else reads who confirms it at the first line's end. With nobody to
 * invite, the button only confirms. Decided, the card stays as it was asked and how it ended takes the buttons' place.
 */
export function CalendarProposalCardView({ message, card }: { message: Message; card: CalendarProposalCard }) {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const actors = useActors();
  const dir = useDirectory(org.id);
  const toast = useToast();
  const placeOf = useProposalPlace();
  const decide = useCalendarProposal(org.id, { channelId: message.channelId, messageId: message.id });
  const p = card.proposal;
  const label = t("chat.body.calendar_proposal", { title: p.title });
  // Who confirmed isn't on the card: almost always who asked, whose calendar it went on.
  const ended =
    p.status === "pending"
      ? null
      : p.status === "confirmed"
        ? proposalConfirmedText(t, p, p.requesterUserId)
        : t("calendar.proposalDismissed");
  const result = ended && <EventPillResult quiet={p.status !== "confirmed"}>{ended}</EventPillResult>;
  // Ended, the buttons keep their room and are gone from sight and reach: how it ended stands over it.
  const held = ended ? ({ style: { visibility: "hidden" }, disabled: true } as const) : {};
  const mine = p.requesterUserId === me.user.id || can(org, "configure");
  const run = (decision: "confirm" | "dismiss") =>
    decide.mutate(
      { proposal: p, decision },
      { onError: (error) => toast.show(errorText(t, error, i18n.language), "error") },
    );
  const requester = p.requesterUserId ? actors.name({ type: "person", id: p.requesterUserId }) : "";
  const confirming = decide.isPending && decide.variables?.decision === "confirm";
  return (
    <RequestCard
      id={`cal:${message.id}`}
      kind="event"
      agent={dir.anyAgent(p.agentId)}
      runId={message.agentRunId}
      label={label}
      mine={mine}
      // Whoever only reads it finds how it ended where whom it waited for was.
      waitingFor={result ?? (requester ? t("ask.waitingFor", { name: requester }) : undefined)}
      what={p.title}
      heading={{
        title: p.title,
        where: proposalDetail(t, i18n.language, p, actors.name, placeOf(p)),
      }}
      lead={p.note ?? undefined}
      locked={decide.isPending}
      ended={mine && ended !== null}
      actions={
        mine && (
          <>
            {result && <div className="cal-proposal__ended">{result}</div>}
            <Button variant="primary" size="sm" loading={confirming} onClick={() => run("confirm")} {...held}>
              {proposalConfirmText(t, p, me.user.id)}
            </Button>
            <Button size="sm" onClick={() => run("dismiss")} {...held}>
              {t("calendar.otherTime")}
            </Button>
          </>
        )
      }
    />
  );
}
