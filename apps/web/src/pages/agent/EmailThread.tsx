import {
  type Agent,
  type AgentEmailItem,
  type AgentEmailThread,
  type AgentEmailWriters,
  useAgentEmailActions,
  useAgentEmailThread,
} from "@agenteschat/client";
import {
  type EmailAsk,
  type EmailFolder,
  type EmailNames,
  emailAsk,
  emailFolderOf,
  emailLine,
  emailWho,
  firstShown,
  hasHeldText,
  heldLine,
  unansweredLine,
  waitsLine,
  withoutSignature,
} from "@agenteschat/client/lib/agent-email";
import { isGone } from "@agenteschat/client/lib/errors";
import { formatBytes } from "@agenteschat/client/lib/files";
import { clockAt, formatShortDate, formatTime } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { messagePath } from "@agenteschat/client/lib/message-links";
import { isEmail, savedFileName, sentText, sentLine as sentWords, visibleText } from "@agenteschat/client/lib/text";
import { Avatar, Button, Card, CardHeader, Icon, type IconName, MoreMenu } from "@agenteschat/ui";
import { type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppLink } from "@/chat/AppLink";
import { AgentAvatar } from "@/components/AgentAvatar";
import { AskAgentButton } from "@/components/AskAgentButton";
import { saveBlob } from "@/components/artifacts/fileSaver";
import { MenuEntries } from "@/components/DesktopMenus";
import { DetailsLink } from "@/components/details-link";
import { useOpenEmailFile } from "@/components/EmailFiles";
import { EmailSignature } from "@/components/EmailSignature";
import { ErrorState, LoadingLine, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useEmailNames } from "@/hooks/useEmailNames";
import { useEscClose } from "@/hooks/useEscClose";
import { useWindowActive } from "@/hooks/useWindowActive";
import type { MenuEntry } from "@/lib/context-menu";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { useAgentEdit } from "./context";

/** A name or an address with the icon that ends it: narrow, the icon goes to the next line with the last word. */
export function AddressWithIcon({ text, children }: { text: string; children: ReactNode }) {
  const last = [...text].at(-1) ?? "";
  return (
    <>
      {softBreaks(text.slice(0, text.length - last.length), "@.")}
      {/* Its display said outright, as the breaks' (`softBreaks`). */}
      <span className="agp-mail__last" style={{ display: "inline" }}>
        {last}
        {children}
      </span>
    </>
  );
}

/** A conversation to Spam, with the way back in the toast. */
export function useMoveToSpam() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { agent } = useAgentEdit();
  const toast = useToast();
  const { setSpam } = useAgentEmailActions(org.id, agent.id);
  return (id: string) =>
    // Not in the call's own callbacks, which go with the screen that made it. A failure is said by itself.
    void setSpam.mutateAsync({ id, spam: true }).then(
      () =>
        toast.show(t("agentEmail.spam.done"), "success", {
          label: t("agentPage.undo"),
          run: () => setSpam.mutate({ id, spam: false }),
        }),
      () => {},
    );
}

/**
 * What waits for the person, in one line: a request opens over the page, a question at its card in their own
 * conversation with the agent.
 */
export function AsksLine({ ask, children }: { ask: EmailAsk; children: ReactNode }) {
  const { org } = useOrg();
  const className = "agp-mail__asks ac-iconline";
  const line = (
    <>
      <Icon name="waiting" size={16} className="agp-mail__waits" />
      <span>{children}</span>
      <Icon name="chevronRight" size={16} className="agp-mail__go" />
    </>
  );
  if (!("question" in ask))
    return (
      <DetailsLink item={{ kind: "approval", id: ask.approvalId }} className={className}>
        {line}
      </DetailsLink>
    );
  const { channelId, messageId } = ask.question;
  return (
    <AppLink path={messagePath(org.id, { id: messageId, channelId, threadId: null })} className={className}>
      {line}
    </AppLink>
  );
}

/**
 * One conversation, the oldest email first. Opened, it is read. Every name, subject and text in it was typed by a
 * stranger: shown as text, its links as they are written, no picture of theirs loaded, and with the characters that turn its
 * direction written out (`sentText`), or a file's name could pass for another. An address has every unseen character
 * written out (`visibleText`): it is what tells who really wrote. `row`: its line in the list, shown until the
 * conversation comes.
 */
export function EmailThread({
  id,
  row,
  writers,
  folder,
  fromSpam,
  onBack,
}: {
  id: string;
  row: AgentEmailThread | undefined;
  writers: AgentEmailWriters | undefined;
  /** Where it was opened from, and goes back to; null: where it belongs. */
  folder: EmailFolder | null;
  /** Its row in Spam was just pressed. */
  fromSpam: boolean;
  onBack: (folder: EmailFolder) => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { agent } = useAgentEdit();
  const g = agentGrammar(agent.name);
  const thread = useAgentEmailThread(org.id, agent.id, id);
  const { markRead, markUnread } = useAgentEmailActions(org.id, agent.id);
  const moveToSpam = useMoveToSpam();
  const [whole, setWhole] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const emails = useRef<HTMLOListElement>(null);
  useEffect(() => back.current?.focus({ preventScroll: true }), []);
  // It gets the screen, as in any mail app: the agent's page goes up out of sight, once there is enough to scroll.
  const came = !thread.isPending;
  useEffect(() => {
    if (came) bar.current?.scrollIntoView?.({ block: "start" });
  }, [came]);
  useEffect(() => {
    if (whole) emails.current?.focus({ preventScroll: true });
  }, [whole]);
  // Also what arrives while it is open, once the person is here to see it.
  const here = useWindowActive();
  const unread = thread.data?.unread && here;
  const read = useEffectEvent(() => markRead.mutate({ id, asOf: thread.data?.asOf }));
  useEffect(() => {
    if (unread) read();
  }, [unread]);

  const now = thread.data ?? row;
  const subject = sentWords(now?.subject ?? "") || t("approval.email.noSubject");
  const items = thread.data?.items ?? [];
  const ask = thread.data?.mine ? emailAsk(thread.data) : null;
  const from = folder ?? emailFolderOf(items);
  const goBack = () => onBack(from);
  useEscClose(goBack);
  // Settled as it opens: an email that comes in meanwhile is added under what is being read, and hides none of it.
  const [firstId, setFirstId] = useState<string>();
  if (firstId === undefined && items.length > 0) setFirstId(items[firstShown(items, from)]?.id);
  // Pressed in Spam, one alone in its conversation opens by itself: that press was for it. Once, and settled by the first
  // read since: nothing that comes in later opens, nor what is held only then. What is kept from an earlier opening may
  // lack an email or a virus found since: it is never opened by, and one alone in it isn't drawn until that read ends.
  const [opens, setOpens] = useState(fromSpam);
  const lone = items.length === 1 && !thread.data?.more && items[0]?.state === "held";
  // Marking it read writes what is kept, which alone counts as fetched: only an ended read says what is there now.
  const fresh = thread.isFetchedAfterMount && thread.fetchStatus === "idle" && thread.failureCount === 0;
  const settling = opens && !fresh && thread.isFetching && thread.failureCount === 0;
  if (opens && !settling && items.length > 0 && !(lone && fresh)) setOpens(false);
  const older = whole
    ? 0
    : Math.max(
        0,
        items.findIndex((item) => item.id === firstId),
      );
  const cameIn = items.findLast((item) => item.direction === "in");
  // The agent never reads one held back.
  const last = items.findLast((item) => item.state !== "held");
  const names = useEmailNames();
  const mixed = items.some((item) => item.state !== "held");
  const nameOf = (address: string) => {
    const by = items.find((item) => item.direction === "in" && item.fromAddress === address);
    return emailWho(by?.fromName ?? null, address, names);
  };
  const unanswered = unansweredLine(t, thread.data, cameIn, { agent: agent.name, org: org.name, writers });
  const runFailed = Boolean(unanswered) && thread.data?.reason === "run_failed";
  const other = last && (last.direction === "in" ? last.fromAddress : last.to[0]);
  const entries: MenuEntry[] = [];
  // A server that says no `asOf` is older than both.
  const marks = Boolean(thread.data?.asOf);
  if (marks && cameIn)
    entries.push({
      kind: "item",
      id: "unread",
      label: t("contextMenu.markUnread"),
      icon: "mail",
      run: () => {
        // First back to the list: open, it would be read again at once.
        goBack();
        markUnread.mutate(id);
      },
    });
  if (marks && items.some((item) => item.direction === "in" && item.state !== "held"))
    entries.push({
      kind: "item",
      id: "spam",
      label: t("agentEmail.spam.move"),
      icon: "shield",
      run: () => {
        goBack();
        moveToSpam(id);
      },
    });
  return (
    <Card as="section" className="agp-card agp-mailbox" aria-labelledby="agent-mail-subject">
      <div className="ac-acts agp-mail__bar" ref={bar}>
        <Button ref={back} size="sm" variant="ghost" icon="chevronLeft" onClick={goBack}>
          {t(`agentEmail.folder.${from}`)}
        </Button>
        {entries.length > 0 && (
          <MoreMenu>
            <MenuEntries entries={entries} />
          </MoreMenu>
        )}
      </div>
      {thread.isPending && thread.fetchStatus === "paused" ? (
        <ErrorState message={t("common.offline")} onRetry={() => void thread.refetch()} />
      ) : thread.isError && !thread.data ? (
        <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />
      ) : (
        <>
          <CardHeader
            id="agent-mail-subject"
            title={
              <span className="agp-mail__subject" dir="auto">
                {now ? subject : t("common.loading")}
              </span>
            }
          />
          {now?.state === "waiting" &&
            (ask ? (
              <div className="agp-mail__notes">
                <AsksLine ask={ask}>{waitsLine(t, ask, agent.name)}</AsksLine>
              </div>
            ) : (
              <FactLine icon="waiting">
                {now.mine ? t("agentEmail.waitingYou") : t("agentEmail.waitsOther", g)}
              </FactLine>
            ))}
          {thread.isPending || (settling && lone) ? (
            <LoadingList count={2} />
          ) : (
            <ol className="agp-list agp-mail__thread" ref={emails} tabIndex={-1}>
              {older > 0 ? (
                <li className="ac-acts">
                  <Button size="sm" variant="ghost" icon="chevronDown" onClick={() => setWhole(true)}>
                    {t("agentEmail.showEarlier", { count: older })}
                  </Button>
                </li>
              ) : (
                thread.data?.more && <li className="agp-mail__fact">{t("agentEmail.earlier")}</li>
              )}
              {items.map((item, i) =>
                i < older ? null : (
                  <EmailItem
                    key={item.id}
                    threadId={id}
                    item={item}
                    // Every read moves it, also one that finds the same: what is said of an email's age moves with it.
                    readAt={thread.dataUpdatedAt}
                    agent={agent}
                    writers={writers}
                    answers={thread.data?.more || items.slice(0, i).some((before) => before.direction === "in")}
                    nameOf={nameOf}
                    names={names}
                    mixed={mixed}
                    onOpened={opens && lone ? () => setOpens(false) : undefined}
                  />
                ),
              )}
            </ol>
          )}
          {unanswered && (
            <FactLine icon={thread.data?.reason === "not_needed" ? "info" : "alert"}>{unanswered}</FactLine>
          )}
          {last && (
            <span className="agp-mail__ask">
              <AskAgentButton
                size="sm"
                agent={agent}
                label={t(runFailed ? "agentEmail.askAnswer" : "agentEmail.ask", g)}
                // None of the stranger's words: what is in the draft goes to the agent as the person's own.
                draft={
                  other && isEmail(other)
                    ? t(runFailed ? "agentEmail.answerDraft" : "agentEmail.askDraft", {
                        address: visibleText(other),
                        date: formatShortDate(i18n.language, last.at),
                      })
                    : undefined
                }
              />
            </span>
          )}
        </>
      )}
    </Card>
  );
}

/** The name of a file the agent attached, which opens it for whoever sees it in the Drive. */
function SentFile({ file }: { file: { id: string; version?: number | null; name: string } }) {
  const open = useOpenEmailFile({ id: file.id, version: file.version ?? null });
  const name = <bdi>{sentWords(file.name)}</bdi>;
  return open ? (
    <Button variant="link" onClick={open}>
      {name}
    </Button>
  ) : (
    name
  );
}

const FactLine = ({ icon, children }: { icon: IconName; children: ReactNode }) => (
  <p className="agp-mail__fact ac-iconline">
    <Icon name={icon} size={14} />
    <span>{children}</span>
  </p>
);

/**
 * One email: who and when, its text, and in one small line what became of it. The addresses are behind the name.
 * `answers`: something came in before it, so one the agent sent answers it.
 */
function EmailItem({
  threadId,
  item,
  readAt,
  agent,
  writers,
  answers,
  nameOf,
  names,
  mixed,
  onOpened,
}: {
  threadId: string;
  item: AgentEmailItem;
  readAt: number;
  agent: Agent;
  writers: AgentEmailWriters | undefined;
  answers: boolean;
  /** Who an address is, as this conversation calls it. */
  nameOf: (address: string) => string;
  names: EmailNames;
  /** The conversation has emails that aren't in Spam: one that is says so. */
  mixed: boolean;
  /** Given, one in Spam opens by itself, and says so once it has. */
  onOpened: (() => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const [open, setOpen] = useState(false);
  const factsId = useId();
  const sender = useRef<HTMLButtonElement>(null);
  const ours = item.direction === "out";
  const held = item.state === "held";
  // Let out by the person, the line they pressed is gone: the keyboard goes on from the sender's name.
  const [released, setReleased] = useState(false);
  useEffect(() => {
    if (released && !held) sender.current?.focus();
  }, [released, held]);
  // The server's own picture of the agent's, never one that came in.
  const signature = ours && item.signature?.picture ? item.signature : null;
  const text = signature && item.text ? withoutSignature(item.text, signature) : item.text;
  const who = ours ? agent.name : emailWho(item.fromName, item.fromAddress, names);
  const [to, more] = [item.to[0], item.to.length + item.cc.length - 1];
  const line = emailLine(
    t,
    item,
    { answers, readAt, nameOf: (userId) => dir.memberById.get(userId)?.name },
    { agent: agent.name, org: org.name, writers },
  );
  const facts: [string, string][] = [
    [t("approval.email.from"), visibleText(item.fromAddress)],
    [t("approval.email.to"), item.to.map(visibleText).join(", ")],
    [t("approval.email.cc"), item.cc.map(visibleText).join(", ")],
    [t("agentEmail.date"), `${formatShortDate(i18n.language, item.at, true)} ${formatTime(i18n.language, item.at)}`],
  ];
  if (held)
    return (
      <HeldEmail
        threadId={threadId}
        item={item}
        agent={agent}
        who={who}
        mixed={mixed}
        onOpened={onOpened}
        onReleased={() => setReleased(true)}
      />
    );
  return (
    <li className="ac-mediarow ac-mediarow--row ac-mediarow--dense agp-mail__email">
      <span className="ac-mediarow__face">
        {ours ? (
          <AgentAvatar agentId={agent.id} name={agent.name} size="sm" />
        ) : (
          <Avatar kind="person" name={who} size="sm" />
        )}
      </span>
      <span className="ac-mediarow__head">
        {/* One box: narrow, the kit lays each part of a head out on its own. */}
        <span className="agp-mail__names">
          <Button
            ref={sender}
            variant="bare"
            className="agp-mail__who"
            aria-expanded={open}
            aria-controls={factsId}
            onClick={() => setOpen(!open)}
          >
            <AddressWithIcon text={who}>
              <Icon name="chevronDown" size={14} inline className="agp-mail__more" />
            </AddressWithIcon>
          </Button>
          {/* Whose answer it is says nothing of who got it. */}
          {ours && to && (
            <span className="agp-mail__to">
              {t("agentEmail.to", { people: `\u2068${nameOf(to)}\u2069${more > 0 ? ` +${more}` : ""}` })}
            </span>
          )}
        </span>
      </span>
      <time className="ac-mediarow__end agp-mail__when" dateTime={item.at}>
        {clockAt(i18n.language, item.at)}
      </time>
      <div className="ac-mediarow__body">
        <dl id={factsId} className="agp-mail__facts" hidden={!open}>
          {facts.map(
            ([label, value]) =>
              value && (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{softBreaks(value, "@.")}</dd>
                </div>
              ),
          )}
        </dl>
        {text && (
          <p className="agp-mail__text" dir="auto">
            {sentText(text)}
          </p>
        )}
        {signature && <EmailSignature shown={signature} name={agent.name} />}
        <EmailFiles email={{ threadId, itemId: item.id }} files={item.attachments} agentId={agent.id} />
        {line && <FactLine icon={line.sign}>{line.text}</FactLine>}
      </div>
    </li>
  );
}

type EmailFileOf = AgentEmailItem["attachments"][number];

/** The files of an email: buttons for the ones that came in, a line each for the agent's own. */
function EmailFiles({
  email,
  files,
  agentId,
}: {
  email: { threadId: string; itemId: string };
  files: EmailFileOf[];
  agentId: string;
}) {
  const { t, i18n } = useTranslation();
  const received = files.flatMap((file) => (file.n === undefined ? [] : [{ ...file, n: file.n }]));
  if (received.length > 0)
    return (
      <span className="ac-acts agp-mail__acts">
        {received.map((file) => (
          <ReceivedFile key={file.n} email={email} file={file} agentId={agentId} />
        ))}
      </span>
    );
  return files.map((file, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: two files of one email may have one name
    <FactLine key={i} icon="file">
      {file.id ? (
        <SentFile file={{ ...file, id: file.id }} />
      ) : (
        <bdi>{sentWords(file.name) || t("live.conversation.untitled")}</bdi>
      )}{" "}
      {formatBytes(i18n.language, file.size)}
    </FactLine>
  ));
}

/** Pressed, it is saved on the person's device, never opened here. */
function ReceivedFile({
  email,
  file,
  agentId,
}: {
  email: { threadId: string; itemId: string };
  file: EmailFileOf & { n: number };
  agentId: string;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { file: get } = useAgentEmailActions(org.id, agentId);
  const untitled = t("live.conversation.untitled");
  const name = sentWords(file.name) || untitled;
  const size = formatBytes(i18n.language, file.size);
  return (
    <Button
      size="sm"
      icon="download"
      wrap
      className="ac-iconline agp-mail__file"
      loading={get.isPending}
      aria-label={t("agentEmail.downloadFile", { name: `\u2068${name}\u2069 ${size}` })}
      onClick={() =>
        // Not in the call's own callbacks, which go with the screen that made it. A failure is said by itself.
        void get.mutateAsync({ ...email, n: file.n }).then(
          (bytes) =>
            saveBlob(new Blob([bytes], { type: "application/octet-stream" }), savedFileName(file.name) || untitled),
          () => {},
        )
      }
    >
      <span>
        <bdi>{name}</bdi> <span className="agp-mail__size">{size}</span>
      </span>
    </Button>
  );
}

/**
 * An email in Spam: one line of a list. Pressed, it says why it is there and what it says, and "Not spam", which lets the
 * agent at it, stands under both. That press is what asks for its text, never the opening of the conversation, but for one
 * alone in it, pressed in Spam (`onOpened`): each reading of it is on record. It is asked for once, and goes with the
 * screen.
 */
function HeldEmail({
  threadId,
  item,
  agent,
  who,
  mixed,
  onOpened,
  onReleased,
}: {
  threadId: string;
  item: AgentEmailItem;
  agent: Agent;
  who: string;
  mixed: boolean;
  onOpened: (() => void) | undefined;
  onReleased: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { release, heldText } = useAgentEmailActions(org.id, agent.id);
  const [open, setOpen] = useState(Boolean(onOpened));
  const insideId = useId();
  const email = { threadId, itemId: item.id };
  const address = visibleText(item.fromAddress);
  const words = heldText.data?.text;
  const gone = isGone(heldText.error);
  const read = () => heldText.mutate(email);
  // About to be asked for counts too: open from its first draw, nothing under it moves, and nobody lets it out unread.
  const coming = heldText.isPending || (open && heldText.isIdle && hasHeldText(item));
  // A second run of the effect finds it done.
  const opening = useRef(Boolean(onOpened));
  const opened = useEffectEvent(() => {
    if (!opening.current) return;
    opening.current = false;
    onOpened?.();
    if (hasHeldText(item)) read();
  });
  useEffect(() => opened(), []);
  const more = <Icon name="chevronDown" size={14} inline className="agp-mail__more" />;
  const spam = mixed && <span className="agp-mail__to">{t("agentEmail.folder.spam")}</span>;
  return (
    <li className="agp-mail__spam">
      <Button
        variant="bare"
        className="ac-mediarow ac-mediarow--row agp-mail__press"
        aria-expanded={open}
        aria-controls={insideId}
        onClick={() => {
          setOpen(!open);
          if (!open && hasHeldText(item) && (heldText.isIdle || (heldText.isError && !gone))) read();
        }}
      >
        <span className="ac-mediarow__face">
          <Avatar kind="person" name={who} size="sm" />
        </span>
        <span className="ac-mediarow__head">
          <span className="agp-mail__line">
            {/* Closed, cut at its own end, also where that is on the left. Open, whole: it may be the address. */}
            {open ? (
              <>
                <AddressWithIcon text={who}>{more}</AddressWithIcon>
                {spam}
              </>
            ) : (
              <>
                <span className="agp-mail__name" dir="auto">
                  {softBreaks(who, "@.")}
                </span>
                <span className="agp-mail__last">
                  {more}
                  {spam}
                </span>
              </>
            )}
          </span>
        </span>
        <time className="ac-mediarow__end agp-mail__when" dateTime={item.at}>
          {clockAt(i18n.language, item.at)}
        </time>
      </Button>
      <div id={insideId} className="agp-mail__inside" hidden={!open}>
        <FactLine icon="shield">{heldLine(t, item.reason, agent.name)}</FactLine>
        {who !== address && <FactLine icon="mail">{softBreaks(address, "@.")}</FactLine>}
        {heldText.isError && !gone ? (
          <ErrorState error={heldText.error} onRetry={read} />
        ) : (
          (coming || words !== undefined) && (
            <section className="agp-mail__held" aria-label={t("agentEmail.spam.textLabel")}>
              {words === undefined ? (
                <LoadingLine />
              ) : (
                <p className="agp-mail__text" dir="auto">
                  {sentText(words) || t("agentEmail.spam.noText")}
                </p>
              )}
            </section>
          )
        )}
        {item.releasable && (
          <span className="ac-acts agp-mail__acts">
            <Button
              size="sm"
              loading={release.isPending}
              disabled={coming}
              onClick={(event) => {
                // The second press of a double one on the row that led here, now under the pointer.
                if (event.detail > 1) return;
                release.mutate(email, {
                  onSuccess: () => {
                    onReleased();
                    toast.show(t("agentEmail.spam.moved", agentGrammar(agent.name)));
                  },
                });
              }}
            >
              {t("agentEmail.spam.notSpam")}
            </Button>
          </span>
        )}
      </div>
    </li>
  );
}
