import { type BrowserAgent, PAGE_LIMITS, type PageRef } from "@agenteschat/adapters/browser-device";
import {
  Avatar,
  AvatarStack,
  agentGradient,
  Button,
  CloseButton,
  Composer,
  ComposerFile,
  Icon,
  type IconName,
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuSeparator,
  MenuSub,
  Message,
  MessageLookContext,
  MessageText,
  MoreMenu,
  normalizeAppearance,
  PixelSpinner,
} from "@agenteschat/ui";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BrowserSky, Portrait } from "./BrowserSky";
import { Card, type Decision } from "./Card";
import {
  type Chat,
  type ChatMessage,
  inOrder,
  isMine,
  newsOf,
  type Piece,
  requestOf,
  saidAt,
  shown,
  useChats,
  waitsFor,
  workingRun,
} from "./conversations";
import { cut } from "./cut";
import { type DraftActs, DraftCard, draftIn, type Placed } from "./Draft";
import { Knows, useKnows } from "./Knows";
import type { Controls } from "./panel";
import {
  type Activity,
  ask,
  type Credential,
  type Issue,
  type PageAct,
  type Profile,
  type SharedTab,
  type View,
} from "./protocol";
import { Approval } from "./Sharing";
import { Text } from "./Text";
import { type OpenTab, useOpenTabs, usePage } from "./usePage";
import { type Found, usePageTools } from "./usePageTools";
import { PageNews, useWatches, WatchCard, Watching, whenSaid } from "./Watching";
import { doing, filesSaid, t, tabsSaid, together, watchSaid, whyNot } from "./words";

const look = (agent: BrowserAgent) => normalizeAppearance(agent.appearance);
const colorOf = (agent: BrowserAgent) => look(agent).color ?? "sky";
/** How long words written for a field wait for the person to open one: later, an empty field is for something else. */
const DRAFT_WAITS_MS = 60_000;
/** A message waits this long for its pages to let the agents in, and then goes without the tab of one that doesn't. */
const SHARE_MS = 2_500;
const after = (ms: number) => new Promise<undefined>((resolve) => setTimeout(resolve, ms));

function Face({ agent, size = "md", state }: { agent: BrowserAgent; size?: "sm" | "md"; state?: "thinking" }) {
  return <Avatar kind="agent" size={size} name={agent.name} appearance={look(agent)} state={state} />;
}

/** A page as a chip: on the composer, and on the message it went with. */
function PageChip({ page, icon, onRemove }: { page: PageRef; icon?: string; onRemove?: () => void }) {
  const [broken, setBroken] = useState(false);
  const words = page.element?.label ?? page.selection?.replace(/\s+/g, " ");
  const mark: IconName = page.element ? "pointer" : page.selection ? "quote" : "globe";
  return (
    <span className="page-chip" data-solo={onRemove ? undefined : ""}>
      {icon && !broken && !words ? (
        <img src={icon} alt="" width={16} height={16} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      ) : (
        <Icon name={mark} size={16} />
      )}
      <bdi title={page.url}>{words ?? page.title}</bdi>
      {onRemove && <CloseButton label={t("withoutPage")} onClick={onRemove} />}
    </span>
  );
}

const fileName = (name: string) => name.replace(/[\\/:*?"<>|]/g, " ").trim();

/** What a message is about: its page, or how many of them. */
function Pages({ pages, onRemove }: { pages: (PageRef & { icon?: string })[]; onRemove?: () => void }) {
  const [page, ...more] = pages;
  if (!page) return null;
  if (!more.length) return <PageChip page={page} icon={page.icon} onRemove={onRemove} />;
  return (
    <span className="page-chip" data-solo={onRemove ? undefined : ""} title={pages.map((p) => p.title).join("\n")}>
      <Icon name="layers" size={16} />
      <bdi>{tabsSaid(pages.length)}</bdi>
      {onRemove && <CloseButton label={t("withoutPage")} onClick={onRemove} />}
    </span>
  );
}

type Line = { key: string; at: number; text: string; state: Activity["state"] };
/** What the agent did since the turn began: control by control in the browser, and its other tools by name. */
function linesOf(agentId: string, chat: Chat | undefined, recent: Activity[]): Line[] {
  const from = chat?.since ?? Number.POSITIVE_INFINITY;
  const browser = recent
    .filter((s) => s.agentId === agentId && s.at >= from)
    .map((s) => ({ key: `b${s.id}`, at: s.at, text: doing(s.action, s.state, s.target), state: s.state }));
  const tools = (chat?.tools ?? [])
    .filter((s) => s.tool !== "personal_browser")
    .map((s) => ({
      key: `t${s.at}`,
      at: s.at,
      text: doing(s.tool, s.done ? "done" : "working", s.detail),
      state: s.done ? ("done" as const) : ("working" as const),
    }));
  return [...browser, ...tools].sort((a, b) => a.at - b.at);
}

function StepMark({ state }: { state: Line["state"] }) {
  if (state === "working") return <PixelSpinner size={14} />;
  if (state === "asked") return <Icon name="waiting" size={18} />;
  return <Icon name={state === "done" ? "check" : "alert"} size={18} tone={state === "done" ? "ok" : "danger"} />;
}

/** Before an agent's first step: the file of what goes to it first may still be on its way up. */
const startsWith = (messages: ChatMessage[]) =>
  t(messages.find((m) => m.sending === "now")?.meta.artifacts?.length ? "sending" : "thinking");

/** One agent's work as it happens: the last things it did, then what it does now. `asks`: it waits for the person. */
function Steps({ lines, start, asks }: { lines: Line[]; start: string; asks: boolean }) {
  const shown = (asks ? lines.filter((line) => line.state !== "working") : lines).slice(-6);
  const now = shown.at(-1)?.state === "working";
  return (
    <ol className="steps" aria-live="polite">
      {shown.map((line) => (
        <li key={line.key} data-now={line.state === "working" || undefined}>
          <StepMark state={line.state} />
          <span>{line.text}</span>
        </li>
      ))}
      {!now && (
        <li key="now" data-now>
          <StepMark state={asks ? "asked" : "working"} />
          <span>{asks ? t("asked") : shown.length ? t("goingOn") : start}</span>
        </li>
      )}
    </ol>
  );
}

/** The way to the tab an agent works in, while the person looks at another. */
function SeeTab({ agentId, talk: { view, front, watch } }: { agentId: string; talk: Talk }) {
  const mine = view.tabs.filter((g) => g.agentId === agentId);
  const last = view.recent.findLast((s) => s.agentId === agentId);
  const tab = mine.find((g) => g.handle === last?.handle) ?? mine.at(-1);
  if (!tab || tab.tabId === front) return null;
  return (
    <Button variant="ghost" size="sm" className="see" onClick={() => watch(tab)}>
      {t("reveal")} <Icon name="external" size={14} />
    </Button>
  );
}

/** Why a message didn't go, and the way to send it again as it was. */
function Unsent({ message, again }: { message: ChatMessage; again: (clientId: string) => void }) {
  if (message.sending !== "failed") return null;
  return (
    <div className="ac-msg__unsent" role="alert">
      <p className="ac-msg__error ac-iconline">
        <Icon name="alert" size={16} />
        <span>{`${t("unsent")} ${whyNot(message.issue ?? "offline")}`}</span>
      </p>
      <button type="button" className="ac-link" onClick={() => again(message.clientId ?? "")}>
        {t("again")}
      </button>
    </div>
  );
}

const pagesOf = (message: ChatMessage) => message.meta.pages ?? [];
/** A request that got there, or is on its way: what an agent says next answers it. */
const heard = (message: ChatMessage) => isMine(message) && message.sending !== "failed";

/**
 * `before`: what the person said last. The page it was about isn't named again while they stay on it. `again`: how one
 * that didn't go is sent again. None: each agent it was for says that.
 */
function Mine({ message, before, again }: { message: ChatMessage; before?: ChatMessage; again?: Talk["again"] }) {
  const pages = pagesOf(message);
  const [page] = pages;
  // The picture of what they pointed at is that chip already.
  const attached =
    message.meta.artifacts?.filter((file) => file.title !== `${fileName(page?.element?.label ?? "")}.jpg`) ?? [];
  const same =
    pages.length === 1 && !page?.selection && !page?.element && before && page?.url === pagesOf(before)[0]?.url;
  const passed = message.meta.forwarded;
  // A GIF sent in the app is nothing to show here.
  if (!message.body && !pages.length && !attached.length && !passed) return null;
  const failed = !!again && message.sending === "failed";
  return (
    <Message own run="solo" author={t("you")} time="" className={failed ? "mine ac-msg--failed" : "mine"}>
      <MessageText>
        {!same && <Pages pages={pages} />}
        {attached.map((file) => (
          <span key={file.id} className="page-chip" data-solo="">
            <Icon name="attach" size={16} />
            <bdi>{file.title}</bdi>
          </span>
        ))}
        {message.body}
        {passed && (
          <blockquote data-solo={message.body ? undefined : ""}>
            <p className="from">
              <Icon name="forward" size={14} />
              <span>{passed.deleted ? t("passedGone") : `${t("passedFrom")} ${passed.authorName}`}</span>
            </p>
            <Text>{passed.body}</Text>
          </blockquote>
        )}
      </MessageText>
      {again && <Unsent message={message} again={again} />}
    </Message>
  );
}

type Talk = {
  agents: BrowserAgent[];
  chats: Record<string, Chat>;
  view: View;
  decide: (id: string, approvalId: string, decision: Decision) => Promise<void>;
  /** The conversation with one of them, in the app. */
  open: (id: string) => void;
  /** A message that didn't go, by its `clientId`. */
  again: (clientId: string) => void;
  drafts: DraftActs;
  /** The tab in front, and the way to another. */
  front?: number;
  watch: (tab: SharedTab) => void;
};

/** What only the app opens of what an agent said: its files, and the answers its question takes. */
function inApp({ meta: { artifacts = [], question } }: ChatMessage): { key: string; icon: IconName; text: string }[] {
  const files = artifacts.flatMap(({ id, title, deleted }) =>
    deleted ? [] : { key: id, icon: "document" as const, text: title || t("file") },
  );
  const choices = question?.status === "open" ? question.choices?.join(" / ") : undefined;
  return choices ? [...files, { key: "choices", icon: "question", text: choices }] : files;
}
const saysSomething = (message: ChatMessage) => !!message.body.trim() || inApp(message).length > 0;

/** What an agent said: words for a field on their own card, when that is what was asked. */
function Said({
  agent,
  message,
  asked,
  last,
  talk,
}: {
  agent: BrowserAgent;
  message: ChatMessage;
  asked?: ChatMessage;
  last: boolean;
  talk: Talk;
}) {
  const draft = asked?.meta.draft ? draftIn(message.body) : null;
  const lines = inApp(message);
  const { answer } = message.meta.question ?? {};
  return (
    <>
      {draft ? <DraftCard id={message.id} draft={draft} last={last} acts={talk.drafts} /> : <Text>{message.body}</Text>}
      {answer && (
        <p className="decided">
          <Icon name="check" size={16} />
          <span>{answer}</span>
        </p>
      )}
      {lines.length > 0 && (
        <div className="opens">
          {lines.map(({ key, icon, text }) => (
            <Button key={key} variant="well" icon={icon} onClick={() => talk.open(agent.id)}>
              <bdi>{text}</bdi>
              <Icon name="external" size={16} label={t("chat")} />
            </Button>
          ))}
        </div>
      )}
    </>
  );
}

/** Why nothing answers what they said last, as the app says it under that message. */
function Unanswered({ chat }: { chat: Chat | undefined }) {
  const why = chat?.unanswered;
  if (!why || chat.messages.findLast(isMine)?.sending) return null;
  return (
    <p className="decided" role="status">
      <Icon name={why.failed ? "alert" : "waiting"} size={16} tone={why.failed ? "danger" : undefined} />
      <span>{why.words}</span>
    </p>
  );
}

/** One agent: its conversation as the app shows it. */
function One({ agent, talk, messages }: { agent: BrowserAgent; talk: Talk; messages: ChatMessage[] }) {
  const chat = talk.chats[agent.id];
  const working = !!workingRun(chat) || messages.some((m) => m.sending === "now");
  return (
    <>
      {messages.map((message, i) => {
        if (isMine(message))
          return (
            <Mine
              key={message.clientId ?? message.id}
              message={message}
              before={messages.slice(0, i).findLast(isMine)}
              again={talk.again}
            />
          );
        const news = newsOf(message);
        if (news) return <PageNews key={message.id} refs={news} />;
        const asks = chat?.approvals.filter((a) => a.messageId === message.id) ?? [];
        if (asks.length)
          return asks.map((ask) => (
            <Card
              key={ask.id}
              ask={ask}
              decide={(...said) => talk.decide(agent.id, ask.id, ...said)}
              open={() => talk.open(agent.id)}
              see={<SeeTab agentId={agent.id} talk={talk} />}
            />
          ));
        if (!saysSomething(message)) return null;
        const asked = messages.slice(0, i).findLast(heard);
        const last = message === messages.at(-1);
        const said = <Said agent={agent} message={message} asked={asked} last={last} talk={talk} />;
        if (asked?.meta.draft && draftIn(message.body)) return <div key={message.id}>{said}</div>;
        return (
          <Message key={message.id} agent run="solo" author={agent.name} time="">
            <MessageText>{said}</MessageText>
          </Message>
        );
      })}
      {working ? (
        <>
          <Steps
            lines={linesOf(agent.id, chat, talk.view.recent)}
            start={startsWith(messages)}
            asks={talk.view.prompt?.agentId === agent.id}
          />
          <SeeTab agentId={agent.id} talk={talk} />
        </>
      ) : (
        messages.some(isMine) && <Unanswered chat={chat} />
      )}
    </>
  );
}

/** Several agents on the same request: the request once, then each one's part, side by side as it happens. */
function Team({ talk }: { talk: Talk }) {
  const { agents, chats, view } = talk;
  /** A request is as old as the first of its copies that got there. Until one does, it is the last thing said. */
  const age = (copy: ChatMessage) => (copy.sending ? Number.MAX_SAFE_INTEGER - saidAt(copy) : saidAt(copy));
  const asks = new Map<string, ChatMessage>();
  for (const message of agents.flatMap((agent) => shown(chats[agent.id]).filter(isMine))) {
    const copy = asks.get(requestOf(message));
    if (!copy || age(message) < age(copy)) asks.set(requestOf(message), message);
  }
  const turns = [...asks].sort(([, a], [, b]) => inOrder(a, b));
  return turns.map(([key, ask], i) => {
    const last = i === turns.length - 1;
    return (
      <div key={key} className="turn">
        <Mine message={ask} before={turns[i - 1]?.[1]} />
        <ul className="team">
          {agents.map((agent) => {
            const chat = chats[agent.id];
            const mine = chat?.messages ?? [];
            const at = mine.findIndex((m) => requestOf(m) === key);
            const copy = mine[at];
            if (!copy) return null;
            const next = mine.findIndex((m, n) => n > at && heard(m));
            const said = heard(copy) ? mine.slice(at + 1, next < 0 ? undefined : next).filter((m) => !isMine(m)) : [];
            // It answers this one along with what it was told next, under that.
            if (heard(copy) && next >= 0 && !said.length) return null;
            const working = heard(copy) && next < 0 && (!!workingRun(chat) || copy.sending === "now");
            const line = linesOf(agent.id, chat, view.recent).at(-1);
            // What it did last gives way to what it says of it.
            const waits = working && view.prompt?.agentId === agent.id;
            const doingNow = working && (waits || !said.length || line?.state === "working");
            return (
              <li key={agent.id}>
                <Face agent={agent} state={working && !waits ? "thinking" : undefined} />
                <div>
                  <b>{agent.name}</b>
                  {doingNow && (
                    <p className="now" aria-live="polite">
                      {waits ? t("asked") : (line?.text ?? startsWith(mine))}
                    </p>
                  )}
                  <Unsent message={copy} again={talk.again} />
                  {said.map((message) => {
                    const news = newsOf(message);
                    if (news) return <PageNews key={message.id} refs={news} />;
                    const cards = chat?.approvals.filter((a) => a.messageId === message.id) ?? [];
                    if (cards.length)
                      return cards.map((card) => (
                        <Card
                          key={card.id}
                          ask={card}
                          decide={(...said) => talk.decide(agent.id, card.id, ...said)}
                          open={() => talk.open(agent.id)}
                          see={<SeeTab agentId={agent.id} talk={talk} />}
                        />
                      ));
                    const latest = last && message === said.at(-1);
                    return (
                      saysSomething(message) && (
                        <div key={message.id} className="said">
                          <Said agent={agent} message={message} asked={ask} last={latest} talk={talk} />
                        </div>
                      )
                    );
                  })}
                  {!working && next < 0 && <Unanswered chat={chat} />}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );
  });
}

/** With no page in front and nothing said: who is in this browser now. */
function Now({ agents, view, watch }: { agents: BrowserAgent[]; view: View; watch: (tab: SharedTab) => void }) {
  const here = agents.flatMap((agent) => {
    const tab = view.tabs.findLast((g) => g.agentId === agent.id);
    const last = view.recent.findLast((s) => s.agentId === agent.id);
    return tab ? [{ agent, tab, last }] : [];
  });
  if (!here.length) return null;
  return (
    <div className="group">
      <h2>{t("inBrowser")}</h2>
      <ul className="rows">
        {here.map(({ agent, tab, last }) => (
          <li key={agent.id}>
            <button type="button" onClick={() => watch(tab)}>
              <Face agent={agent} size="md" state={last?.state === "working" ? "thinking" : undefined} />
              <span>
                <b>{agent.name}</b>
                <small>{last ? doing(last.action, last.state, last.target) : <bdi>{tab.title}</bdi>}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Shot = { file: File; url: string; view?: string };
type Aim = { key: string; selection?: string; element?: { label: string; html: string }; shot?: Shot };
type Attached = { id: string; file: File; preview?: string };
export type Offer = { act: PageAct; selection?: string; tabId: number; windowId: number; at: number };
/** The server's limits for what goes from here: the size of a file, and how many a message takes. */
const FILE_MAX = 5 * 1024 * 1024;
const FILES_MAX = 10;
const tooBig = ({ file }: Attached) => file.size > FILE_MAX;

/** What is in sight on the tab in front, as a file to send. */
async function capture(name: string): Promise<Shot> {
  const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  const url = await chrome.tabs.captureVisibleTab(win.id ?? chrome.windows.WINDOW_ID_CURRENT, {
    format: "jpeg",
    quality: 85,
  });
  // The panel's own policy lets it fetch no `data:` address.
  const bytes = Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  return { file: new File([bytes], `${fileName(name)}.jpg`, { type: "image/jpeg" }), url };
}

export function ChatPanel({
  credential,
  view,
  profile,
  busy,
  run,
  settings,
  openApp,
  fail,
  fallback,
}: Controls & {
  credential?: Credential;
  view: View;
  profile: Profile;
  settings: () => void;
  openApp: (agentId: string) => void;
  /** Says what didn't work here, or takes it away. */
  fail: (issue?: Issue) => void;
  /** The server has no conversation for the panel yet. */
  fallback: ReactNode;
}) {
  const { agents } = profile;
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [away, setAway] = useState<string>();
  const inFront = usePage(view.server ?? "");
  const page = inFront ?? undefined;
  const field = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  /** The words on the greeting's sky. */
  const copy = useRef<HTMLDivElement>(null);
  const chosen = picked.flatMap((id) => agents.find((a) => a.id === id) ?? []);
  const onTab = view.tabs.filter((g) => g.tabId === page?.tabId);
  /** Nobody was picked: who was at work in the tab in front, the last time a tab could bring its own agent. */
  const [held, setHeld] = useState<string>();
  const [place, setPlace] = useState<string>();
  const first = chosen[0] ?? agents.find((a) => a.id === held) ?? agents[0];
  const to = chosen.length ? chosen : first ? [first] : [];
  const { chats, older, send, again, stop, decide, fresh, whole, read, typing } = useChats(
    credential,
    to.map((a) => a.id),
  );
  /** For what goes on after its render: a message on its way, or sent again later. */
  const live = useRef({ view, chats });
  live.current = { view, chats };
  const known = useKnows(credential, page?.app ? undefined : page);
  /** What they pointed at, or chose to ask about, on one page: it goes with the next message. */
  const [aim, setAim] = useState<Aim>();
  const [others, setOthers] = useState<OpenTab[]>([]);
  const [files, setFiles] = useState<Attached[]>([]);
  /** A value on one page they chose to have watched, before they start it, and what the last one started said. */
  const [value, setValue] = useState<Found & { key: string }>();
  const [started, setStarted] = useState<string>();
  const watches = useWatches();
  const [placed, setPlaced] = useState<Record<string, Placed>>({});
  /** Drafts asked for here, by request, and the page they are for: their words go in its field by themselves. */
  const wanted = useRef(new Map<string, { key: string; until?: number }>());
  const openTabs = useOpenTabs(view.server ?? "", page);
  const act = useRef<(what: PageAct, selection?: string) => void>(() => {});
  /** The window it stands in: beside the pages of one, or by itself. */
  const [home] = useState(() => chrome.windows.getCurrent());
  const tools = usePageTools(page, first, {
    act: (what, selection) => act.current(what, selection),
    value: (found) => {
      if (!page) return;
      setAim(undefined);
      setStarted(undefined);
      setValue({ ...found, key: page.key });
    },
    picked: (element, seen) => {
      if (!page) return;
      setValue(undefined);
      const pointed: Aim = { key: page.key, element };
      setAim(pointed);
      setAway(undefined);
      field.current?.focus();
      if (seen)
        void capture(element.label).then(
          (shot) => setAim((now) => (now === pointed ? { ...now, shot: { ...shot, view: seen } } : now)),
          () => {},
        );
    },
  });
  useEffect(() => {
    void chrome.storage.local
      .get<{ picked?: string[] }>("picked")
      .then(({ picked: last }) => Array.isArray(last) && setPicked((now) => (now.length ? now : last)));
  }, []);
  const pick = (ids: string[]) => {
    setPicked(ids);
    void chrome.storage.local.set({ picked: ids });
    requestAnimationFrame(() => field.current?.focus());
  };
  const only = to.length === 1 ? to[0] : undefined;
  const chat = only && chats[only.id];
  const messages = useMemo(() => shown(chat), [chat]);
  const said = only ? messages.length > 0 : to.some((a) => shown(chats[a.id]).some(isMine));
  // The words being written, and the conversation being read, stay with the agent they are with.
  const open = said || !!text || !!files.length || !!others.length || !!aim || !!value;
  const [here] = onTab;
  const now = `${page?.tabId} ${here?.agentId}`;
  if (inFront !== undefined && now !== place) {
    setPlace(now);
    if (!place || !open) setHeld(here?.agentId);
  }
  const before = chat?.from !== 0 && (chat?.messages.length ?? 0) > messages.length;
  const working = to.filter((a) => workingRun(chats[a.id]));
  const waiting = to.find((a) => waitsFor(chats[a.id]));

  // The last thing said or done stays in view, unless the person scrolled up to read.
  const pinned = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: every change of these can grow the list.
  useLayoutEffect(() => {
    const el = log.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [chats, view.recent, view.prompt, picked]);
  const latest = chat?.messages.at(-1)?.id;
  const reading = only?.id;
  useEffect(() => {
    if (!reading || !latest) return;
    const seen = () => read(reading);
    if (document.hasFocus()) return seen();
    // Said while they are on the page, it is read once they come here.
    window.addEventListener("focus", seen, { once: true });
    return () => window.removeEventListener("focus", seen);
  }, [reading, latest, read]);
  const over = to
    .flatMap((a) => chats[a.id]?.approvals ?? [])
    .flatMap(({ status, params }) => (status === "pending" || status === "approved" ? [] : (params.snapshot?.id ?? [])))
    .join();
  useEffect(() => {
    for (const hold of over.split(",").filter(Boolean)) void ask({ type: "letGo", hold }).catch(() => {});
  }, [over]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what comes next leaves that line behind.
  useEffect(() => setStarted(undefined), [latest]);

  // The words an agent wrote for a field go there by themselves, while it is empty and its page is the one in front.
  // Written before the person opened one, they wait for it, until something else is said.
  const { ready } = tools.field;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a message brings words, and only a field takes them.
  useEffect(() => {
    for (const agent of to) {
      const all = chats[agent.id]?.messages ?? [];
      for (const [request, want] of wanted.current) {
        const at = all.findIndex((m) => requestOf(m) === request);
        const answer = at < 0 ? undefined : all.slice(at + 1).find((m) => !isMine(m) && draftIn(m.body));
        const draft = answer && draftIn(answer.body);
        if (!answer || !draft) continue;
        const again = want.until !== undefined;
        want.until ??= Date.now() + DRAFT_WAITS_MS;
        const since = all.slice(all.indexOf(answer) + 1);
        const late = Date.now() > want.until || !!placed[answer.id] || since.some(isMine);
        if (!late && ((again && !ready) || want.key !== page?.key)) continue;
        wanted.current.delete(request);
        if (!late) void put(answer.id, draft.text, true).then((ok) => ok || wanted.current.set(request, want));
      }
    }
  }, [chats, ready, page?.key]);
  // The browser's own right click opens the panel and leaves here what was chosen. Every panel sees it, and one takes
  // it: the one beside that page, or one in a window of its own.
  useEffect(() => {
    if (!page || !first) return;
    const take = () =>
      navigator.locks.request("offer", async () => {
        const { offer } = await chrome.storage.session.get<{ offer?: Offer }>("offer");
        if (!offer || offer.tabId !== page.tabId) return;
        const { id, type } = await home;
        if (type === "normal" && id !== offer.windowId) return;
        await chrome.storage.session.remove("offer");
        if (Date.now() - offer.at < 60_000)
          act.current(offer.act, offer.selection && cut(offer.selection, PAGE_LIMITS.selection));
      });
    const changed = (changes: object) => "offer" in changes && void take();
    chrome.storage.session.onChanged.addListener(changed);
    void take();
    return () => chrome.storage.session.onChanged.removeListener(changed);
  }, [page, first, home]);

  if (older || !first) return fallback;
  const front = page && away !== page.key ? page : undefined;
  const pointed = aim && aim.key === front?.key ? aim : undefined;
  const watchable = value && value.key === page?.key ? value : undefined;
  // The picture of what they pointed at is one of them. The others wait in the composer for the next message.
  const going = files.slice(0, FILES_MAX - (pointed?.shot ? 1 : 0));
  const beside = others.filter((tab) => tab.tabId !== page?.tabId);
  const about = [...(front ? [front] : []), ...beside].slice(0, PAGE_LIMITS.pages);
  const words = pointed?.selection ?? front?.selection;
  const mark = pointed?.element ? { element: pointed.element } : words ? { selection: words } : {};
  const refs = about.map((p) => ({ url: p.url, title: p.title, icon: p.icon, ...(p === front ? mark : {}) }));
  const put = async (id: string, words: string, auto = false) => {
    const ok = await tools.put(words, auto);
    if (ok) setPlaced((all) => ({ ...all, [id]: "in" }));
    return ok;
  };
  const clear = () => {
    setAim(undefined);
    setOthers([]);
    setValue(undefined);
    setStarted(undefined);
    tools.unmark();
  };
  const talk: Talk = {
    agents: to,
    chats,
    view,
    front: page?.tabId,
    watch: (tab) => void run({ type: "watch", handle: tab.handle }),
    decide,
    open: openApp,
    again,
    drafts: {
      placed,
      field: page?.app ? undefined : tools.field.here,
      put: (id, words) => void put(id, words),
      undo: (id) => void tools.undo().then(() => setPlaced((all) => ({ ...all, [id]: "out" }))),
      shorter: () => void say(t("shorter"), { own: { draft: true } }),
    },
  };

  /**
   * All that is in the composer goes. `own`: a button's words go instead, about the page in front alone or the words
   * selected on it, and what is in the composer waits there.
   */
  const say = async (
    body: string,
    { interrupt, own }: { interrupt?: boolean; own?: { draft?: boolean; selection?: string } } = {},
  ) => {
    if (!body.trim() && !files.length && !pointed) return;
    fail();
    pinned.current = true;
    // One of them writes for the field: two answers would fight for it.
    const ids = (own?.draft ? to.slice(0, 1) : to).map((a) => a.id);
    const pagesHere: OpenTab[] = own ? (page ? [page] : []) : about;
    // Nobody is let into a page of the app's own: what it shows now goes along, also when this is sent again later.
    const shows = pagesHere.some((p) => p.app) ? Promise.race([tools.sight(), after(SHARE_MS)]) : undefined;
    const sites = pagesHere.filter((p) => !p.app);
    const [one] = sites;
    const onIt = async (ids: string[]) => {
      const { view, chats } = live.current;
      // Looked at once for all of them, the one page goes along: they start with it in hand. One at work knows its own.
      const look = pagesHere.length === 1 ? ids.filter((id) => !workingRun(chats[id])) : [];
      const late = after(SHARE_MS);
      let { tabs } = view;
      const share = async ({ tabId, origin }: OpenTab) => {
        // Without it they still have the page's address, and any other they are on.
        const sharing = ask({ type: "share", agentIds: ids, tabId, origin, look }).catch(() => undefined);
        const now = await Promise.race([sharing, late]);
        tabs = now?.tabs ?? tabs;
        return now?.seen;
      };
      // The last tab shared is the one the message is about, also where they are on it already.
      await Promise.all(sites.slice(1).map(share));
      const seen = one && (await share(one));
      const sight = (await shows) ?? "";
      return (id: string) => ({
        has: pagesHere.map(({ tabId, app }) =>
          app ? { shows: sight } : { tab: tabs.find((g) => g.tabId === tabId && g.agentId === id)?.handle },
        ),
        seen: seen?.[id],
      });
    };
    /** Its cursor goes to where its piece begins, long before it writes its first line. */
    const begins = (agentId: string, { part, at }: Piece) => {
      if (one) void ask({ type: "begin", agentId, tabId: one.tabId, words: part, at }).catch(() => {});
    };
    const selected = own?.selection ? { selection: own.selection } : {};
    const pages: PageRef[] = own
      ? pagesHere.map(({ url, title }) => ({ url, title, ...selected }))
      : refs.map(({ icon: _, ...ref }) => ref);
    const sent = own ? [] : [...going.map((f) => f.file), ...(pointed?.shot ? [pointed.shot.file] : [])];
    if (!own) {
      setText("");
      setFiles((now) => now.filter((f) => !going.includes(f)));
      clear();
    }
    const request = send(ids, body.trim() || t("seeThis"), pages, onIt, begins, {
      ...(interrupt ? { steer: "now" } : {}),
      ...(own?.draft ? { draft: true } : {}),
      files: sent,
    });
    if (own?.draft && page && !page.app) wanted.current.set(request.id, { key: page.key });
    await request.done;
  };
  act.current = (what, selection) => {
    if (what === "reply") void say(t("replyThis"), { own: { draft: true, selection } });
    else if (what === "task") void say(t("taskThis"), { own: { selection } });
    else {
      setAway(undefined);
      if (page && selection) {
        // The words take the place of what was pointed at.
        if (aim?.element) tools.unmark();
        setAim({ key: page.key, selection });
      }
      window.focus();
      field.current?.focus();
    }
  };
  const attach = (added: File[]) =>
    setFiles((now) => [
      ...now,
      ...added.map((file) => ({
        id: crypto.randomUUID(),
        file,
        preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
      })),
    ]);

  const status = view.profile?.paused
    ? t("paused")
    : waiting || view.prompt
      ? t("asked")
      : working.length > 1
        ? together(working.length)
        : working.length
          ? t(working.some((a) => onTab.some((g) => g.agentId === a.id)) ? "workingHere" : "atWork")
          : only
            ? only.role
            : together(0);
  const [main, ...rest] = to;
  const name = !main
    ? ""
    : rest.length > 1
      ? `${main.name} +${rest.length}`
      : [main, ...rest].map((a) => a.name).join(", ");
  const ideas: { icon: IconName; text: string }[] = [{ icon: "document", text: t("summarize") }];
  if (page?.fields !== undefined)
    ideas.push(page.fields > 2 ? { icon: "edit", text: t("fillForm") } : { icon: "issue", text: t("findTasks") });
  const hue = main ? colorOf(main) : "sky";
  /** One thing on the page has the panel. */
  const focused = !!pointed?.element || !!watchable;
  /** Nothing said and no site to begin with: the agent's face, on the sky the panel had when it was connected. */
  const greets = !said && !focused && inFront !== undefined && (!page || page.app);
  const earlier = before && only && (
    <Button variant="ghost" size="sm" className="before" onClick={() => whole(only.id)}>
      {t("before")}
    </Button>
  );
  const watching = <Watching watches={watches} end={(id) => void run({ type: "endWatch", id })} />;
  return (
    <div className="chat">
      {greets && <BrowserSky copy={copy} color={hue} paused={profile.paused} stage={first.id} />}
      <header>
        <Menu
          label={t("agent")}
          trigger={
            <Button variant="bare" className="who" aria-label={`${t("agent")} · ${name}`}>
              {rest.length ? (
                <AvatarStack>
                  {to.slice(0, 3).map((a) => (
                    <Face key={a.id} agent={a} size="sm" />
                  ))}
                </AvatarStack>
              ) : (
                main && <Face agent={main} state={working.length && !view.prompt ? "thinking" : undefined} />
              )}
              <span>
                <b>
                  <bdi>{name}</bdi>
                  {agents.length > 1 && <Icon name="chevronDown" size={16} />}
                </b>
                {status && <small aria-live="polite">{status}</small>}
              </span>
            </Button>
          }
        >
          {agents.length > 1 && (
            <>
              <MenuItem icon="members" onSelect={() => pick(agents.map((a) => a.id))}>
                {t("everyone")}
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          {agents.map((a) => (
            <MenuItem key={a.id} leading={<Face agent={a} size="sm" />} onSelect={() => pick([a.id])}>
              {a.name}
            </MenuItem>
          ))}
        </Menu>
        <Button
          variant="ghost"
          icon="edit"
          iconOnly
          aria-label={t("fresh")}
          title={t("fresh")}
          disabled={!said}
          onClick={() => {
            fresh();
            field.current?.focus();
          }}
        />
        <MoreMenu label={t("more")}>
          <MenuItem icon="external" onSelect={() => openApp(first.id)}>
            {t("chat")}
          </MenuItem>
          {onTab.length > 0 && (
            <MenuItem
              icon="close"
              onSelect={() => void Promise.all(onTab.map((g) => run({ type: "unshare", handle: g.handle })))}
            >
              {t("leaveTab")}
            </MenuItem>
          )}
          {!profile.paused && (
            <MenuItem icon="pause" onSelect={() => void run({ type: "pause", paused: true })}>
              {t("pauseAll")}
            </MenuItem>
          )}
          <MenuItem icon="settings" onSelect={settings}>
            {t("settings")}
          </MenuItem>
        </MoreMenu>
      </header>
      <div
        ref={log}
        className="log"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        <MessageLookContext.Provider
          value={{ style: "bubbles", tone: "light", mine: agentGradient(hue)[1], names: false, faces: false }}
        >
          {said ? (
            <>
              {earlier}
              {only ? <One agent={only} talk={talk} messages={messages} /> : <Team talk={talk} />}
            </>
          ) : greets ? (
            <div className="hello">
              <Portrait agent={first} state={profile.paused ? "sleeping" : undefined} />
              <div ref={copy}>
                <h1>{t("hello")}</h1>
                <Now agents={agents} view={view} watch={talk.watch} />
                {watching}
                {earlier}
              </div>
            </div>
          ) : (
            page &&
            !focused && (
              <>
                {!!known?.length && <Knows items={known} server={view.server ?? ""} />}
                <div className="ideas">
                  {ideas.map((idea) => (
                    <Button
                      key={idea.text}
                      icon={idea.icon}
                      disabled={busy}
                      onClick={() => void say(idea.text, { own: {} })}
                    >
                      {idea.text}
                    </Button>
                  ))}
                </div>
                {watching}
                {earlier}
              </>
            )
          )}
          {pointed?.element && (
            <section className="card foot" aria-label={t("whatHere")}>
              <h2>{t("whatHere")}</h2>
              <div className="inset pointed">
                {pointed.shot ? (
                  <img src={pointed.shot.url} alt="" style={{ objectViewBox: pointed.shot.view }} />
                ) : (
                  <Icon name="pointer" size={20} />
                )}
                <ul>
                  {pointed.shot && <li>{t("marked")}</li>}
                  <li>{t("itsAddress")}</li>
                  <li>{t("itsCode")}</li>
                </ul>
              </div>
            </section>
          )}
          {watchable && page && (
            <WatchCard
              key={JSON.stringify(watchable.locator)}
              found={watchable}
              busy={busy}
              cancel={clear}
              start={async (when, every) => {
                const { value: was, label, locator } = watchable;
                const { url, title } = page;
                const watch = { agentId: first.id, url, title, label, locator, was, when, every };
                if (!(await run({ type: "keepWatch", watch }))) return;
                clear();
                pinned.current = true;
                setStarted(watchSaid(whenSaid(when, was)));
              }}
            />
          )}
          {started && said && (
            <p className="decided" aria-live="polite">
              <Icon name="check" size={16} tone="ok" />
              <span>{started}</span>
            </p>
          )}
          {view.prompt && (
            <Approval
              prompt={view.prompt}
              agent={agents.find((a) => a.id === view.prompt?.agentId) ?? first}
              activeId={page?.tabId}
              run={run}
              busy={busy}
            />
          )}
        </MessageLookContext.Provider>
      </div>
      {profile.paused ? (
        <div className="paused">
          <span>
            <b>{t("inControl")}</b>
            <small>{t("manual")}</small>
          </span>
          <Button variant="primary" loading={busy} onClick={() => void run({ type: "pause", paused: false })}>
            {t("resume")}
          </Button>
        </div>
      ) : (
        <Composer
          textareaRef={field}
          value={text}
          onChange={(next) => {
            setText(next);
            if (next) typing(to.map((a) => a.id));
          }}
          onSend={(body, opts) => void say(body, { interrupt: opts?.interrupt })}
          label={`${t("ask")} ${name}`}
          placeholder={working.length ? t("steer") : waiting ? t("askChange") : `${t("ask")} ${name}`}
          sendLabel={t("send")}
          pills={
            about.length || rest.length ? (
              <>
                <Pages
                  pages={refs}
                  onRemove={() => {
                    // What was pointed at goes first, and the page after it.
                    if (!pointed && front) setAway(front.key);
                    clear();
                  }}
                />
                {to.length > 3 && (
                  <span className="page-chip">
                    <Icon name="members" size={16} />
                    <bdi>{`${to.length} ${t("agents").toLowerCase()}`}</bdi>
                    <CloseButton label={t("onlyOne")} onClick={() => pick(to.slice(0, 1).map((a) => a.id))} />
                  </span>
                )}
                {rest.length > 0 &&
                  to.length <= 3 &&
                  to.map((a) => (
                    <span key={a.id} className="page-chip">
                      <Face agent={a} size="sm" />
                      <bdi>{a.name}</bdi>
                      <CloseButton
                        label={`${t("without")} ${a.name}`}
                        onClick={() => pick(to.filter((x) => x !== a).map((x) => x.id))}
                      />
                    </span>
                  ))}
              </>
            ) : undefined
          }
          onFiles={attach}
          attachLabel={t("file")}
          attachments={
            going.length
              ? going.map((f) => (
                  <ComposerFile
                    key={f.id}
                    name={f.file.name}
                    preview={f.preview}
                    status={tooBig(f) ? "failed" : "done"}
                    statusLabel={tooBig(f) ? t("tooBig") : undefined}
                    removeLabel={`${t("remove")} ${f.file.name}`}
                    onRemove={() => setFiles((now) => now.filter((x) => x !== f))}
                  />
                ))
              : undefined
          }
          canSendEmpty={files.length > 0 || !!pointed?.element}
          sendBlocked={going.some(tooBig)}
          notice={
            tools.picking
              ? t(tools.picking === "value" ? "pickValue" : "pointing")
              : files.length > going.length
                ? filesSaid(FILES_MAX, files.length - going.length)
                : undefined
          }
          add={{
            button: t("include"),
            mention: agents.length > 1 ? t("callAgent") : undefined,
            items: page && (
              <>
                {openTabs.length > 0 && (
                  <MenuSub icon="layers" label={t("otherTabs")}>
                    {openTabs.map((tab) => (
                      <MenuCheckboxItem
                        key={tab.tabId}
                        checked={others.some((o) => o.tabId === tab.tabId)}
                        disabled={about.length >= PAGE_LIMITS.pages && !others.some((o) => o.tabId === tab.tabId)}
                        onCheckedChange={(on) =>
                          setOthers((now) => [...now.filter((o) => o.tabId !== tab.tabId), ...(on ? [tab] : [])])
                        }
                      >
                        <bdi>{tab.title}</bdi>
                      </MenuCheckboxItem>
                    ))}
                  </MenuSub>
                )}
                <MenuItem icon="pointer" onSelect={() => tools.pick("thing")}>
                  {t("point")}
                </MenuItem>
                <MenuItem
                  icon="screenShare"
                  onSelect={() =>
                    void capture(cut(page.title, 80)).then(
                      ({ file }) => attach([file]),
                      () => fail("capture"),
                    )
                  }
                >
                  {t("picture")}
                </MenuItem>
                {!page.app && (
                  <>
                    <MenuSeparator />
                    <MenuItem icon="eye" onSelect={() => tools.pick("value")}>
                      {t("watchPage")}
                    </MenuItem>
                  </>
                )}
              </>
            ),
          }}
          mentions={
            agents.length > 1
              ? {
                  listLabel: t("agents"),
                  search: (query) =>
                    agents
                      .filter((a) => !to.includes(a) && a.name.toLowerCase().includes(query.toLowerCase()))
                      .map((a) => ({
                        key: a.id,
                        insert: a.name.replace(/\s+/g, ""),
                        label: a.name,
                        description: a.role || undefined,
                        leading: <Face agent={a} size="sm" />,
                      })),
                  onPick: (item) => {
                    // The agent goes on the request as a chip: the words stay the request alone.
                    setText((now) => now.replace(`@${item.insert} `, ""));
                    pick([...to.map((a) => a.id), item.key]);
                  },
                }
              : undefined
          }
          agentBusy={working.length > 0}
          keepsEsc={working.length > 0}
          working={
            working.length
              ? {
                  stopLabel: working.length > 1 ? t("stopAll") : `${t("stopOne")} ${working[0]?.name}`,
                  onStop: () => void Promise.all(working.map((a) => stop(a.id))),
                }
              : null
          }
        />
      )}
    </div>
  );
}
