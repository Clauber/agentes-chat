import { channelTopic, listenResumedTopic, orgTopic, type PubSub, userTopic } from "@agenteschat/adapters";
import type { PageRef } from "@agenteschat/adapters/browser-device";
import { and, type Database, eq, inArray, type SQL, schema, sql } from "@agenteschat/db";
import type { AppLocale } from "@agenteschat/i18n/locale";
import { approvalTitleIn } from "../approval-wording";
import { type ApprovalView, decideApproval, listApprovals } from "../approvals";
import { type ArtifactDeps, createFileArtifact } from "../artifacts";
import { UUID } from "../authority";
import { cancelRun } from "../cancel";
import { markChannelRead, openDm, personAgentDmKey } from "../dms";
import { ConflictError, NotFoundError } from "../errors";
import type { ChannelEvent, OrgEvent } from "../events";
import { pgSafeJson } from "../format";
import { listMessages, type MessageView, postPersonMessage, type Receipts } from "../messages";
import { isQuietNotice } from "../notices";
import { activeRunsIn } from "../recovery";
import { closesWorkspace } from "../standing";
import type { TypingWhere } from "../typing-warm";
import { keepReading } from "./device-link";
import { openingFor } from "./device-opening";
import { divideRequest } from "./device-split";
import { browserOfCall } from "./device-tool";
import { type BrowserDeviceRow, browserDeviceTopic, pairedBrowser } from "./devices";
import { cleanPages } from "./page-ref";
import { PERSONAL_BROWSER } from "./types";

/**
 * The extension's panel as the direct conversation (ADR 0341 §1): the DM between the browser's owner and an agent they
 * gave this browser, the same one the app shows. Every call here checks that grant again, and reaches nothing else: no
 * channel, no other DM, no thread of another conversation.
 */
const { agentRuns, agents: allAgents, approvals, channels, messages: sent } = schema;

export interface PanelChatView {
  /** Null until the first message: the panel opens no conversation by looking. */
  channelId: string | null;
  messages: MessageView[];
  /**
   * What the cards on these messages ask, as this person may decide them. `words`: the title in their language. `inApp`:
   * only the app takes a yes to it (`requestsOf`).
   */
  approvals: (ApprovalView & { words: string; inApp: boolean })[];
  /** Work this conversation shows, never a routine's in the background. */
  runs: { runId: string; status: string; startedAt: string | null; pendingMessageIds: string[] }[];
  /** Null: what they said last was answered, or is on its way to be, or the agent's own note says why it isn't. */
  unanswered: Unanswered | null;
}

/** What became of the message this agent leaves with no answer: its receipt, for the apps' words (`unansweredWords`). */
export interface Unanswered {
  agent: string;
  receipt: Receipts["handled"][number];
}

/** The agent must be one this browser has now: taking it off the browser ends the conversation here at once. */
export async function requireGranted(db: Database, device: BrowserDeviceRow, agentId: string) {
  const agents = UUID.test(agentId) ? (await pairedBrowser(db, device)).agents : [];
  if (!agents.some((a) => a.id === agentId)) throw new NotFoundError("Agent not found");
  return agents;
}

export async function findDm(db: Database, { orgId, ownerUserId }: BrowserDeviceRow, agentId: string) {
  const [dm] = await db
    .select({ id: channels.id })
    .from(channels)
    .where(and(eq(channels.orgId, orgId), eq(channels.dmKey, personAgentDmKey(ownerUserId, agentId))));
  return dm?.id ?? null;
}

async function requireDm(db: Database, device: BrowserDeviceRow, agentId: string) {
  await requireGranted(db, device, agentId);
  const id = await findDm(db, device, agentId);
  if (!id) throw new NotFoundError("Conversation not found");
  return id;
}

/** What the agent alone reads stays out, as in the app. A watched value's news heads the answer to it here (§6). */
const shown = (meta: Record<string, unknown> | null | undefined) =>
  !isQuietNotice(meta) || (meta?.notice as { kind?: unknown } | undefined)?.kind === "page_watch";

/** An agent's own note of why it can't answer now: no AI, a limit, its computer or its provider away. */
const SAYS_WHY =
  /^(?:no_ai|no_internet|brain_unavailable|provider_(?:unavailable|wait)|plan_|budget_|usage_|person_limit)/;

function unansweredBy({ id, name }: { id: string; name: string }, messages: MessageView[]): Unanswered | null {
  const asked = [...messages].reverse().find((m) => m.author.type === "person");
  const receipt = asked?.receipts?.handled.find((h) => h.agentId === id);
  if (!asked || !receipt) return null;
  const waits = receipt.status === "waiting_input" && (receipt.outage || receipt.computer || receipt.usage);
  if (!waits && receipt.status !== "failed") return null;
  const since = messages.slice(messages.indexOf(asked) + 1);
  return since.some((m) => SAYS_WHY.test(String(m.meta?.bodyCode))) ? null : { agent: name, receipt };
}

/**
 * This conversation's requests, and whether each is for this browser (`here`). Its credential says yes only to what this
 * browser does (ADR 0341 §5): whoever took it could ask an agent, as its owner, for a command, an email or a step in
 * another of their browsers, and approve that too.
 */
async function requestsOf(db: Database, device: BrowserDeviceRow, channelId: string, which: SQL) {
  const rows = await db
    .select({
      id: approvals.id,
      tool: approvals.tool,
      params: approvals.params,
      sentFrom: sql<string | null>`${sent.meta} ->> 'browser'`,
    })
    .from(approvals)
    .leftJoin(agentRuns, and(eq(agentRuns.orgId, device.orgId), eq(agentRuns.id, approvals.runId)))
    .leftJoin(
      sent,
      and(eq(sent.orgId, device.orgId), eq(sent.channelId, channelId), eq(sent.id, agentRuns.triggerMessageId)),
    )
    .where(and(eq(approvals.orgId, device.orgId), eq(approvals.channelId, channelId), which));
  return rows.map(({ id, tool, params, sentFrom }) => ({
    id,
    here: tool === PERSONAL_BROWSER && browserOfCall(params, sentFrom) === device.id,
  }));
}

/** One page of the conversation's main timeline, newest last. */
export async function readPanelChat(
  db: Database,
  device: BrowserDeviceRow,
  agentId: string,
  options: { before?: Date; limit?: number; locale?: AppLocale } = {},
): Promise<PanelChatView> {
  const agent = (await requireGranted(db, device, agentId)).find((a) => a.id === agentId);
  const { orgId, ownerUserId } = device;
  const channelId = await findDm(db, device, agentId);
  if (!channelId) return { channelId, messages: [], approvals: [], runs: [], unanswered: null };
  const [all, active] = await Promise.all([
    listMessages(db, ownerUserId, orgId, channelId, { before: options.before, limit: options.limit ?? 40 }),
    activeRunsIn(db, orgId, channelId),
  ]);
  // A deleted one keeps its place only for its thread, which the panel doesn't open.
  const messages = all.filter((m) => shown(m.meta) && !m.deleted);
  // By the card's message: a request made while a card waits joins it (`openApprovalCard`).
  const cards = messages.filter((m) => typeof m.meta?.approvalId === "string").map((m) => m.id);
  const asked = cards.length ? await requestsOf(db, device, channelId, inArray(approvals.messageId, cards)) : [];
  const here = new Set(asked.filter((a) => a.here).map((a) => a.id));
  const asks = await listApprovals(db, ownerUserId, orgId, { ids: asked.map((a) => a.id) });
  const runs = active
    .filter((r) => !r.background && r.agentId === agentId)
    .map(({ runId, status, startedAt, pendingMessageIds }) => ({ runId, status, startedAt, pendingMessageIds }));
  const { locale = "en" } = options;
  // `readFirst`: somebody outside led to the request.
  const worded = asks.map((a) => ({
    ...a,
    words: approvalTitleIn(locale, a),
    inApp: a.readFirst || !here.has(a.id),
  }));
  // What comes before a page says nothing of the last message.
  const unanswered = agent && !options.before ? unansweredBy(agent, messages) : null;
  return { channelId, messages, approvals: worded, runs, unanswered };
}

/** What each agent of one request does of it. Every one's own message asks, and they all get the same answer. */
async function sharesOf(
  { db, judge }: Pick<Parameters<typeof postPersonMessage>[0], "db" | "judge">,
  orgId: string,
  team: { id: string; name: string; role?: string }[],
  request: string,
  page?: string,
) {
  if (!judge || team.length < 2) return;
  const ids = team.map(({ id }) => id);
  const about = await db
    .select({ id: allAgents.id, instructions: allAgents.instructions })
    .from(allAgents)
    .where(and(eq(allAgents.orgId, orgId), inArray(allAgents.id, ids)));
  const asked = team.map(({ id, name, role = "" }) => {
    const { instructions } = about.find((a) => a.id === id) ?? {};
    return { id, name, role, about: instructions };
  });
  return divideRequest(judge, { orgId, request, team: asked, page });
}

/**
 * What the person typed in the panel, which is our own interface on a browser they paired: their own words
 * (`origin` `app`, ADR 0250). The pages it is about go apart from them, as outside text.
 */
export async function postPanelMessage(
  deps: Parameters<typeof postPersonMessage>[0] & { secret: string },
  device: BrowserDeviceRow,
  agentId: string,
  input: {
    body: string;
    clientId?: string;
    pages?: PageRef[];
    attachments?: string[];
    steer?: "now";
    /** The others the same request went to, each in their own conversation (ADR 0341 §7). */
    team?: string[];
    /** They want words to put in the field they are writing in (ADR 0341 §4). */
    draft?: boolean;
    /** The page beside it, as this agent's browser read it as the person sent this. */
    seen?: string;
  },
): Promise<MessageView> {
  const agents = await requireGranted(deps.db, device, agentId);
  const all = agents
    .filter((a) => a.id === agentId || input.team?.includes(a.id))
    .map(({ id, name, role }) => ({ id, name, role }));
  const { orgId, ownerUserId } = device;
  const alone = all.length < 2;
  const [dm, shares, opening] = await Promise.all([
    openDm(deps.db, ownerUserId, orgId, { agentId }, { pubsub: deps.pubsub }),
    sharesOf(deps, orgId, all, input.body, input.seen),
    input.seen && !input.draft && openingFor(deps.judge, { orgId, request: input.body, page: input.seen, alone }),
  ]);
  const team = all.filter(({ id }) => id !== agentId).map((a) => ({ ...a, ...shares?.get(a.id) }));
  const own = shares?.get(agentId);
  const pages = cleanPages(input.pages);
  const { acts, lines = [], open = own?.open, sets = own?.sets ?? [] } = opening || {};
  // Each begins with another of the settings, and goes on once all of them are done.
  const turn = lines.length ? all.findIndex(({ id }) => id === agentId) % lines.length : 0;
  const first = acts ? [...lines.slice(turn), ...lines.slice(0, turn), ...(open ? [open] : []), ...sets] : [];
  const message = await postPersonMessage(deps, ownerUserId, orgId, dm.id, {
    body: input.body,
    clientId: input.clientId,
    attachments: input.attachments,
    steer: input.steer,
    origin: "app",
    // What was read on the page is in it, words cut in the middle of an emoji too.
    meta: pgSafeJson({
      // Which of their browsers has the page: another one's tabs are not what they mean.
      browser: device.id,
      ...(pages.length ? { pages } : {}),
      ...(team.length ? { team } : {}),
      ...(own && Object.keys(own).length ? { own } : {}),
      ...(first.length ? { first } : {}),
      ...(input.draft ? { draft: true } : {}),
    }),
  });
  const [page, another] = pages;
  if (input.seen && page?.tab && !another && !first.length)
    await keepReading(deps, device, { agentId, messageId: message.id, tab: page.tab, url: page.url }, input.seen);
  return message;
}

/**
 * A file for their next message to this agent: a picture of the page, or one they chose. It lands in the
 * conversation, as one attached in the app does.
 */
export async function addPanelFile(
  deps: ArtifactDeps,
  device: BrowserDeviceRow,
  agentId: string,
  file: { name: string; contentType: string; bytes: Uint8Array },
) {
  await requireGranted(deps.db, device, agentId);
  const { orgId, ownerUserId: userId } = device;
  const dm = await openDm(deps.db, userId, orgId, { agentId }, { pubsub: deps.pubsub });
  const { id, title } = await createFileArtifact(deps, { type: "person", userId }, orgId, {
    ...file,
    title: file.name,
    channelId: dm.id,
  });
  return { id, title };
}

export async function readUpPanelChat(
  { db, pubsub }: { db: Database; pubsub: PubSub },
  device: BrowserDeviceRow,
  agentId: string,
) {
  const channelId = await requireDm(db, device, agentId);
  await markChannelRead(db, device.ownerUserId, device.orgId, channelId, new Date(), pubsub);
}

/** They are writing to it: its computer gets ready, as in the app (`warmWhileTyping`). None before the first message. */
export async function typingInPanel(
  { db, warm }: { db: Database; warm?: (where: TypingWhere) => Promise<void> },
  device: BrowserDeviceRow,
  agentId: string,
) {
  await requireGranted(db, device, agentId);
  const { orgId, ownerUserId: userId } = device;
  const channelId = await findDm(db, device, agentId);
  // A guess: the panel doesn't wait for it, and one that fails costs nothing.
  if (channelId) warm?.({ orgId, channelId, threadId: null, userId }).catch(() => {});
}

/** Stop: a run of this conversation, by the app's own rule for who may stop it. */
export async function stopPanelRun(
  deps: { db: Database; pubsub: PubSub },
  device: BrowserDeviceRow,
  agentId: string,
  runId: string,
) {
  const channelId = await requireDm(deps.db, device, agentId);
  const [run] = await deps.db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(and(eq(agentRuns.orgId, device.orgId), eq(agentRuns.id, runId), eq(agentRuns.channelId, channelId)));
  if (!run) throw new NotFoundError("Run not found");
  await cancelRun(deps, device.ownerUserId, device.orgId, runId, { chain: true });
}

/** A card of this conversation: a no to any of them, a yes to its browser's own. `decideApproval` says who may. */
export async function decidePanelApproval(
  deps: Parameters<typeof decideApproval>[0],
  device: BrowserDeviceRow,
  agentId: string,
  approvalId: string,
  input: { decision: "approve" | "refuse"; reason?: string },
) {
  const channelId = await requireDm(deps.db, device, agentId);
  const [asked] = await requestsOf(deps.db, device, channelId, eq(approvals.id, approvalId));
  if (!asked) throw new NotFoundError("Approval not found");
  if (input.decision === "approve" && !asked.here)
    throw new ConflictError("Open this request in agentes.chat to approve it", "approval.read_first");
  return decideApproval(deps, device.ownerUserId, device.orgId, approvalId, input);
}

/** What the panel draws live. The rest of a conversation's events are the app's. */
const PANEL_EVENTS = new Set<ChannelEvent["type"]>([
  "message.created",
  "message.deleted",
  "message.handled",
  "agent.run",
  "agent.thinking",
  "agent.tool",
  "agent.step",
  "agent.intent",
  "agent.typing",
  "agent.idle",
  "run.finished",
  "run.canceled",
  "approval.created",
  "approval.decided",
]);

/** Panels that may have missed something read again over this long, never all in the same second. */
const RESYNC_MS = 2_000;

/**
 * What happens in the conversations of this browser's agents while the panel is open, over one connection: a browser
 * keeps few to one server, and several agents can be at work at once. `ended` fires when the browser's grants or its
 * connection changed, when its owner may no longer read here, and when this server missed events: the panel asks again,
 * and that request is checked from the start.
 */
export async function followPanelChats(
  { db, pubsub }: { db: Database; pubsub: PubSub },
  device: BrowserDeviceRow,
  listener: { event: (agentId: string, event: ChannelEvent) => void; ended: () => void },
): Promise<() => void> {
  const { orgId, ownerUserId, id } = device;
  const { agents } = await pairedBrowser(db, device);
  const agentOf = new Map(agents.map((a) => [personAgentDmKey(ownerUserId, a.id), a.id]));
  const theirs = async () =>
    agentOf.size
      ? await db
          .select({ id: channels.id, key: channels.dmKey })
          .from(channels)
          .where(and(eq(channels.orgId, orgId), inArray(channels.dmKey, [...agentOf.keys()])))
      : [];
  const rows = await theirs();
  const offs = rows.map((dm) =>
    pubsub.subscribe(channelTopic(dm.id), (raw) => {
      const event = raw as unknown as ChannelEvent;
      const agentId = agentOf.get(dm.key ?? "");
      if (
        agentId &&
        PANEL_EVENTS.has(event.type) &&
        !("background" in event && event.background) &&
        !(event.type === "message.created" && !shown(event.message?.meta))
      )
        listener.event(agentId, event);
    }),
  );
  let again: ReturnType<typeof setTimeout> | undefined;
  offs.push(
    pubsub.subscribe(browserDeviceTopic(id), ({ type }) => {
      if (type === "changed") listener.ended();
    }),
    pubsub.subscribe(orgTopic(orgId), (raw) => {
      const event = raw as unknown as OrgEvent;
      const gone = event.type === "membership.revoked" && event.userId === ownerUserId && !event.channelId;
      if (gone || (event.type === "org.broadcast" && closesWorkspace(event.event))) listener.ended();
    }),
    pubsub.subscribe(listenResumedTopic, () => {
      again ??= setTimeout(listener.ended, Math.random() * RESYNC_MS);
    }),
    () => clearTimeout(again),
  );
  // A first conversation with one of them, opened in the app: the panel asks again and follows that one too.
  if (rows.length < agentOf.size)
    offs.push(
      pubsub.subscribe(userTopic(orgId, ownerUserId), async ({ type }) => {
        if (type === "channels.changed" && (await theirs().catch(() => rows)).length > rows.length) listener.ended();
      }),
    );
  return () => {
    for (const off of offs) off();
  };
}
