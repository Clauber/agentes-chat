import type { Agent, AppNotification } from "@agenteschat/client";
import { memo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, DecisionRow, FacePile, PersonAvatar, Text, useFontScale } from "@/ui";
import { os } from "@/ui/Text";
import { RequestCard } from "../approvals/RequestCard";
import { useRowDirectory } from "../chat/row-data";
import { type TalkAsked, useTalkDecision, useTalkRequest } from "../chat/TalkAsks";
import { isDeviceNotice } from "../devices/logic";
import { DeviceNoticeCard } from "../devices/notices";
import type { CardMenu } from "../shared/CardDots";
import { Face } from "../shared/Face";
import { useColors, useSince } from "../shared/hooks";
import { showActionSheet } from "../shared/PickerSheet";
import { Tile } from "../shared/parts";
import { WAITING_FACE, WaitingCard } from "../shared/WaitingCard";
import { CUT_LINES, fitsStrip, STRIP_LINES } from "../shared/waiting-fit";
import { useLimitDecision } from "../usage/people";
import { joinRequestLine, noticeIcon } from "./logic";
import { useNoticeTitle } from "./noticeTitle";
import { type WaitingOne, waitingVerb, waitingWords } from "./waiting-cards";

/** Where the cards lead, as the screen that holds them knows it. */
export interface WaitingDoors {
  /** Whether there is somewhere to open it. */
  leads: (n: AppNotification) => boolean;
  /** Opens it where it is answered, read from then on. */
  open: (n: AppNotification) => void;
  /** Its card opened it by itself: it is read. */
  read: (n: AppNotification) => void;
  /** What waits down the page, each card whole. */
  whole: () => void;
}

interface NoticeProps {
  n: AppNotification;
  /** How wide it stands in a strip. None in a column, where it is as tall as what it says. */
  width?: number | undefined;
  onOpen: (() => void) | undefined;
}

/**
 * One thing waiting on you, as its card (`WaitingCard`): a request, a device's ask, someone who wants to talk to an
 * agent or use more of the AI are decided on it; a question, the agent's browser, a secret, who wants to join open where
 * they are answered.
 */
export const WaitingOneCard = memo(function WaitingOneCard({
  one,
  width,
  doors,
}: {
  one: WaitingOne;
  width?: number;
  doors: WaitingDoors;
}) {
  const { n } = one;
  if (!n) return <RequestCard approval={one.approval} width={width} />;
  if (one.approval) return <RequestCard approval={one.approval} width={width} onOpen={() => doors.read(n)} />;
  if (isDeviceNotice(n.kind))
    return <DeviceNoticeCard item={n} {...(width ? { strip: { width, onWhole: doors.whole } } : {})} />;
  const props = { n, width, onOpen: doors.leads(n) ? () => doors.open(n) : undefined };
  if (n.kind === "talk_request") return <TalkCard {...props} />;
  if (n.kind === "usage_limit") return <LimitCard {...props} />;
  return <NoticeCard {...props} />;
});

/** `answer`: the keys that decide it on the card itself, given only where all of it shows. */
function NoticeCard({ n, width, onOpen, answer }: NoticeProps & { answer?: { keys: ReactNode; menu?: CardMenu } }) {
  const { t, i18n } = useTranslation();
  const since = useSince();
  const scale = useFontScale();
  const dir = useRowDirectory();
  const actor = n.actors[0];
  const agentId = actor?.type === "agent" ? actor.id : null;
  const name = actor ? dir.nameOf({ type: agentId ? "agent" : "person", id: actor.id }) : "";
  const words = waitingWords(t, n, useNoticeTitle(n), name, i18n.language);
  const whole = !width || fitsStrip({ title: words.title, words: [words.why] }, width, scale, os);
  const decided = answer && whole;
  return (
    <WaitingCard
      agentId={agentId}
      leading={<Asker n={n} />}
      name={words.name}
      from={[words.place, since(n.updatedAt)].filter(Boolean).join(" · ")}
      title={words.title}
      titleLines={width ? STRIP_LINES.title : 0}
      {...(onOpen ? { onPress: onOpen } : {})}
      {...(decided
        ? { decision: answer.keys, menu: answer.menu ?? null }
        : { action: onOpen ? { label: t(`mobile.activityNow.${waitingVerb(n.kind)}`), onPress: onOpen } : null })}
    >
      {words.why ? (
        <Text variant="subhead" tone="muted" numberOfLines={whole ? undefined : CUT_LINES}>
          {words.why}
        </Text>
      ) : null}
    </WaitingCard>
  );
}

/** Who asks, when it isn't an agent: a person's face, those who want to join by their initials, else a mark. */
function Asker({ n }: { n: AppNotification }) {
  const { t } = useTranslation();
  const c = useColors();
  const person = n.actors.find((a) => a.type !== "agent");
  if (person) return <Face who={{ type: "person", id: person.id }} size={WAITING_FACE} live={false} />;
  if (n.kind === "join_request")
    return (
      <FacePile size={WAITING_FACE} ground={c.raised}>
        {joinRequestLine(t, n).faces.map((face, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two names at most, and two people can share one
          <PersonAvatar key={`${i}-${face}`} name={face} size={WAITING_FACE} />
        ))}
      </FacePile>
    );
  return <Tile icon={noticeIcon(n)} size={WAITING_FACE} />;
}

/** Someone wants to talk to an agent I look after: let this one through, not now, or always in its ⋯. */
function TalkCard(props: NoticeProps) {
  const request = useTalkRequest(props.n);
  return request ? <TalkDecision {...props} {...request} /> : <NoticeCard {...props} />;
}

function TalkDecision({ agent, ask, ...props }: NoticeProps & { agent: Agent; ask: TalkAsked }) {
  const { t } = useTranslation();
  const { title } = useNoticeTitle(props.n);
  const { run, always, busy } = useTalkDecision(agent, ask);
  return (
    <NoticeCard
      {...props}
      answer={{
        keys: (
          <DecisionRow
            main={
              <Button
                variant="primary"
                size="ask"
                wide
                label={t("talkAsk.once")}
                disabled={busy}
                onPress={() => run("once")}
              />
            }
            other={
              <Button
                variant="secondary"
                size="ask"
                wide
                label={t("talkAsk.notNow")}
                disabled={busy}
                onPress={() => run("denied")}
              />
            }
          />
        ),
        menu: {
          label: t("common.more"),
          disabled: busy,
          onPress: () => showActionSheet(title, [{ label: t("talkAsk.always"), icon: "check", onPress: always }]),
        },
      }}
    />
  );
}

/** A person at their limit asks for more: raised or refused here. */
function LimitCard(props: NoticeProps) {
  const { t } = useTranslation();
  const decision = useLimitDecision(props.n);
  if (!decision) return <NoticeCard {...props} />;
  const { raise, refuse } = decision;
  // With no amount to raise it to, it is raised where their use shows.
  const main = raise ?? (props.onOpen ? { label: t("mobile.activityNow.review"), onPress: props.onOpen } : null);
  return (
    <NoticeCard
      {...props}
      answer={{
        keys: (
          <DecisionRow
            main={main ? <Button variant="primary" size="ask" wide disabled={refuse.loading} {...main} /> : undefined}
            other={<Button variant="secondary" size="ask" wide disabled={raise?.loading ?? false} {...refuse} />}
          />
        ),
      }}
    />
  );
}
