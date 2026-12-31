import {
  AGENT_MAIL_FILES_MAX_BYTES,
  AgentMailError,
  FileTooLargeError,
  MailAuthError,
  MailError,
  type PubSub,
} from "@agenteschat/adapters";
import { and, desc, type Executor, eq, gte, ne, or, type SQL, schema, sql } from "@agenteschat/db";
import { getAgent } from "../agents";
import type { ArtifactDeps } from "../artifacts";
import {
  fedByInbound,
  fedByWebhook,
  mailFed,
  mailWriterLeft,
  type RunAuthority,
  runAuthorityById,
  strangerMail,
  UUID,
} from "../authority";
import { sha256 } from "../crypto";
import { plainLines, stripInvisible } from "../email/inert";
import { publishListChanged } from "../events";
import { saveMailAttachment } from "../mail/attachment";
import { cardFiles, cardMail, fileIdsArg, fileIdsOf, filesToAttach, withFilesWords } from "../mail/files";
import { mailedLinks } from "../mail/mailed-links";
import { type MailPreviewFile, mailDetail, withoutReplyPrefix } from "../mail/preview";
import { isEmailAddress, oneLine, withoutHalfLink } from "../mail/text";
import { getMembership } from "../organizations";
import { runReadOutsideById } from "../outside";
import { workspaceLocale } from "../requester";
import { isRightHandId } from "../right-hand";
import { lodiReach } from "../right-hand-reach";
import { holderIdOf } from "../runs";
import { approvalsLevelOf } from "../tools/run-policy";
import type { CallCheck, ToolContext, ToolDefinition, ToolOutput, ToolSource } from "../tools/types";
import { untrustedBlock } from "../untrusted";
import { type AgentAddress, agentMailFor } from "./addresses";
import { isGoneThread } from "./domains";
import { type AgentMailItem, distinctAddresses, forWriterOf, mailLines, mailPart, teammatesAt } from "./ingest";
import { answersTooFast, emailHealth, OUTGOING, recipientsSql, sendLimitReached } from "./limits";
import { checksForYou } from "./prompt";
import { ASIDE_UNTOLD, checksLine, ONLY_THEIRS, ownMailNow, setAside } from "./self";
import {
  answeredSince,
  everyone,
  type OwnEmail,
  pausedWhy,
  type SendResult,
  STOPPED,
  saysTheSame,
  sendOwnEmail,
  sendStopped,
  signed,
} from "./send";
import {
  type AgentSignature,
  carriedPicture,
  ownLines,
  pictureFor,
  type Signer,
  signatureSettings,
  signaturesOn,
} from "./signature";
import { readsEmail } from "./views";

const { agentAddresses, agentMailItems, agentMailThreads, agents, organizationSettings, organizations, users } = schema;

const RECIPIENTS_MAX = 10;
const THREAD_EMAILS = 30;
const THREAD_CHARS = 40_000;
const EMAIL_CHARS = 20_000;
const SNIPPET_CHARS = 400;
/** How far back a search tells of emails set aside, unless it says since when. */
const ASIDE_MS = 7 * 24 * 3600_000;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: unknown) => distinctAddresses(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
const refuse = (message: string): CallCheck => ({ ok: false, message });

const ID = { type: "string", minLength: 1, maxLength: 100 };
const PEOPLE = { type: "array", items: { type: "string", maxLength: 320 }, maxItems: RECIPIENTS_MAX };
const BODY = {
  type: "string",
  minLength: 1,
  maxLength: 50_000,
  description: "Plain text. Your name and the workspace's are added at the end.",
};
const NO_EMAIL = "There is no such email here.";
const WRITER_LEFT = "Whoever wrote this email is no longer in the workspace: don't answer it.";
const ANSWERED_SINCE =
  "A later email of theirs was answered since this was asked, so it was not sent. If something in it is still missing, answer their newest email.";
const TOO_FAST =
  "Too many answers in this conversation in a short time. End your turn: the next email may be answered later.";

/** An email as a call would send it, and the address it leaves from. Its picture left out: not settled yet. */
type Planned = OwnEmail & { from: string };

/** The run a call belongs to, as the email tools read it. Made anew for each call, so its reach is as of now. */
interface Reader extends Reach {
  ctx: ToolContext;
  authority: RunAuthority | null;
  /** Somebody outside is behind it. */
  stranger: boolean;
}

/**
 * Which of the agent's emails a run may read. `theirs`: those the person it works for wrote or got. `thread`: the
 * conversation of the email that started it.
 */
interface Reach {
  reads: "all" | "theirs" | "thread" | "nothing";
  which: SQL;
}

/**
 * Never a held email. An outsider's run reads what its writer may get. The right hand's own mailbox is one for the whole
 * workspace, so it reads there for the person it works for, where they alone get the answer: what its Email page shows
 * them, or the emails they are in. A run an email started reads that conversation, a colleague's too.
 */
async function reachOf(ctx: ToolContext, authority: RunAuthority | null): Promise<Reach> {
  const its = and(eq(agentMailItems.agentId, ctx.agentId), ne(agentMailItems.state, "held")) as SQL;
  const rightHand = await isRightHandId(ctx.db, ctx.orgId, ctx.agentId);
  if (mailFed(authority) && (rightHand || strangerMail(authority))) {
    const { itemId } = authority.mail;
    const thread = and(
      its,
      sql`${agentMailItems.threadId} = (select i.thread_id from ${agentMailItems} i where i.id = ${itemId}::uuid)`,
      or(forWriterOf(itemId), eq(agentMailItems.runId, ctx.runId), sql`${agentMailItems.id} = ${itemId}::uuid`),
    ) as SQL;
    return { reads: "thread", which: thread };
  }
  if (!rightHand) return { reads: "all", which: its };
  const reach = await lodiReach(ctx);
  const [agent, membership] = reach?.alone
    ? await Promise.all([getAgent(ctx.db, ctx.orgId, ctx.agentId), getMembership(ctx.db, reach.personId, ctx.orgId)])
    : [];
  if (!reach || !agent || !membership) return { reads: "nothing", which: sql`false` };
  if (readsEmail(agent, reach.personId, membership)) return { reads: "all", which: its };
  return { reads: "theirs", which: and(its, withPerson(reach.personId)) as SQL };
}

/** Whether a run finds whatever is sent to the agent's address, a sign-up's code included: only then it signs up with it. */
export const readsAllOwnMail = async (ctx: ToolContext, authority: RunAuthority | null): Promise<boolean> =>
  (await reachOf(ctx, authority)).reads === "all";

/** The emails a person wrote from, or got at, their account's address: a confirmed one, or it is only a claim. */
const withPerson = (userId: string): SQL => sql`exists (select 1 from ${users} u
  where u.id = ${userId} and u.email_verified
    and ((${agentMailItems.verified} and ${agentMailItems.memberId} = u.id and ${agentMailItems.fromAddress} = lower(u.email))
      or (${agentMailItems.state} <> 'failed' and ${recipientsSql} @> array[lower(u.email)])))`;

async function emailOf(reader: Reader, id: string): Promise<AgentMailItem | null> {
  if (!UUID.test(id)) return null;
  const [item] = await reader.ctx.db
    .select()
    .from(agentMailItems)
    .where(and(reader.which, eq(agentMailItems.id, id)));
  return item ?? null;
}

/** Whether an email is of a conversation whose address was removed with its domain (`isGoneThread`). */
async function isGone(db: Executor, { threadId }: AgentMailItem): Promise<boolean> {
  if (!threadId) return false;
  const [thread] = await db
    .select({ providerThreadId: agentMailThreads.providerThreadId })
    .from(agentMailThreads)
    .where(eq(agentMailThreads.id, threadId));
  return !!thread && isGoneThread(thread);
}

/** An email for the model, its words from `start`: an outsider's as data, the agent's own as they are. */
function shown(item: AgentMailItem, max: number, start = 0): string {
  // Cut already, its end saying how to read on: the block's own cut would take that away.
  if (item.direction === "in") return untrustedBlock("email", mailLines(item, max, start), max * 2 + 1000);
  const to = [...item.toAddresses, ...item.ccAddresses].join(", ");
  const state = item.state === "failed" ? "not sent" : item.state;
  const files = item.attachments.map(({ name }) => oneLine(name)).join("; ");
  return `You wrote to ${to} (${state}, ${item.at.toISOString()})\nSubject: ${oneLine(item.subject ?? "", 500)}${files && `\nAttachments: ${files}`}\n\n${mailPart(item, max, start)}`;
}

/** Whether every one of `recipients` is a colleague, or got an email of this agent that a person approved. */
async function known(db: Executor, { orgId, agentId }: ToolContext, recipients: string[]): Promise<boolean> {
  const { inside } = await teammatesAt(db, orgId, recipients);
  for (const address of recipients) {
    if (inside.has(address)) continue;
    const [approved] = await db
      .select({ id: agentMailItems.id })
      .from(agentMailItems)
      .where(
        and(
          eq(agentMailItems.agentId, agentId),
          OUTGOING,
          sql`${agentMailItems.approvalId} is not null and ${recipientsSql} @> array[${address}]`,
        ),
      )
      .limit(1);
    if (!approved) return false;
  }
  return true;
}

/** An agent's own email (ADR 0333): built in, the switch of its address the only grant. */
export function createAgentMailToolSource({
  artifacts,
  pubsub,
}: {
  artifacts?: ArtifactDeps;
  pubsub?: PubSub;
} = {}): ToolSource {
  return {
    name: "agent-mail",
    async tools(ctx, run) {
      if (!agentMailFor(ctx.orgId)) return [];
      const [own] = await ctx.db
        .select({
          address: agentAddresses,
          agent: agents.name,
          look: agents.appearance,
          workspace: organizations.name,
          accent: organizations.accent,
          everyone: { signature: organizationSettings.mailSignature, own: organizationSettings.mailSignatureOwn },
        })
        .from(agentAddresses)
        .innerJoin(agents, eq(agents.id, agentAddresses.agentId))
        .innerJoin(organizations, eq(organizations.id, agentAddresses.orgId))
        .leftJoin(organizationSettings, eq(organizationSettings.orgId, agentAddresses.orgId))
        .where(and(eq(agentAddresses.agentId, ctx.agentId), agentAddresses.isCurrent));
      // One whose inbox is being made has them too: an email it may send now leaves once the inbox is there.
      if (!own?.address.enabled || own.address.state === "failed") return [];
      const authority = run ? await run.authority : await runAuthorityById(ctx.db, ctx.orgId, ctx.runId);
      const stranger = strangerMail(authority);
      // An integration app's message, a widget's refresh, a mission's thread: none of them writes to people.
      if (authority?.kind === "unattended" && authority.reason === "app" && !mailFed(authority)) return [];
      if (authority?.kind === "routine" && authority.brief?.widget) return [];
      if (!mailFed(authority) && (await run?.mission?.())) return [];
      const paused = mailFed(authority) ? await emailHealth(ctx.db, ctx.orgId) : null;
      return ownMailTools({
        reader: { ctx, authority, stranger, ...(await reachOf(ctx, authority)) },
        address: own.address,
        signer: { ...own, orgId: ctx.orgId, locale: await workspaceLocale(ctx.db, ctx.orgId) },
        signature: signaturesOn(ctx.orgId) ? signatureSettings(own.address.signature, own.everyone).used : null,
        artifacts,
        pubsub,
        closed: paused?.status === "paused" ? ` You can't send now: ${pausedWhy(paused)}` : "",
      });
    },
  };
}

function ownMailTools(o: {
  reader: Reader;
  address: AgentAddress;
  signer: Signer;
  /** What it signs with; null: its name and the workspace's alone. */
  signature: AgentSignature | null;
  artifacts?: ArtifactDeps;
  pubsub?: PubSub;
  /** Added to what the senders say of themselves: why they can't send now. */
  closed: string;
}): ToolDefinition[] {
  const { reader, address, signer, signature } = o;
  const { authority, stranger, reads } = reader;
  // Who was set aside is the workspace's to know: never in a run somebody outside feeds.
  const tellsAside = reads === "all" && authority !== null && !fedByWebhook(authority) && !fedByInbound(authority);

  /**
   * Which address is a colleague's is from inside, and what these tools answer a stranger's run may be passed on with
   * nobody asked (`NOTHING_INSIDE`). Such a run has no tool to write to them in the chat either.
   */
  const tellsTeam = !stranger;

  /** What the outbound check is told of the links in these emails, as shown. */
  const linksIn = (emails: { item: AgentMailItem; text: string }[]) =>
    mailedLinks(
      reader.ctx,
      [address.address],
      emails.map(({ item, text }) => ({ at: item.storedAt, text })),
    );

  const make = (
    name: string,
    description: string,
    properties: Record<string, unknown>,
    required: string[],
    rest: Pick<ToolDefinition, "execute"> & Partial<ToolDefinition>,
  ): ToolDefinition => ({
    name: `mail_own_${name}`,
    description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    scope: "",
    ...rest,
  });

  const search = make(
    "search",
    `Search the emails of your own address, newest first: ${reads === "all" ? "also a sign-up or sign-in code or link sent to it" : "here only those the person you work for wrote or got"}. The answer starts with the address you have now.`,
    {
      query: { type: "string", maxLength: 200, description: "Words in the subject or the text." },
      from: { type: "string", maxLength: 320, description: "An address, or part of one." },
      since: { type: "string", maxLength: 40, description: "Only emails after this date and time (ISO 8601)." },
      limit: { type: "integer", minimum: 1, maximum: 20 },
    },
    [],
    {
      readsOutside: true,
      execute: async (input, { db, orgId, agentId }) => {
        const has = (words: unknown, columns: SQL) =>
          str(words).trim()
            ? sql`position(lower(${str(words).trim()}) in lower(concat_ws(' ', ${columns}))) > 0`
            : undefined;
        const since = str(input.since) ? new Date(str(input.since)) : null;
        if (since && Number.isNaN(since.getTime())) return { content: "since is not a date.", isError: true };
        const items = await db
          .select()
          .from(agentMailItems)
          .where(
            and(
              reader.which,
              has(input.query, sql`${agentMailItems.subject}, ${agentMailItems.text}`),
              has(input.from, sql`${agentMailItems.fromAddress}, ${agentMailItems.fromName}`),
              since ? gte(agentMailItems.at, since) : undefined,
            ),
          )
          .orderBy(desc(agentMailItems.at))
          .limit(typeof input.limit === "number" ? input.limit : 10);
        const own = await ownMailNow(db, { id: agentId, orgId }, reads === "all");
        // Whatever words it looked for: a match would tell something of what they say.
        const aside = tellsAside
          ? await setAside(
              db,
              agentId,
              gte(agentMailItems.at, since ?? new Date(Date.now() - ASIDE_MS)),
              str(input.from).trim(),
            )
          : reads === "theirs"
            ? ONLY_THEIRS
            : ASIDE_UNTOLD;
        const found = items.map((item) => ({ item, text: snippet(item) }));
        const lines = found.map(
          ({ item, text }) => `Thread id: ${item.threadId ?? "none yet"}\n${checked(item, text)}`,
        );
        return {
          content: [own, ...(lines.length > 0 ? lines : ["No emails found."]), aside].filter(Boolean).join("\n\n"),
          data: await linksIn(found),
        };
      },
    },
  );

  const read = make(
    "read",
    "Read one email thread of your own address, oldest first. To read on in one long email of it, give email_id and start.",
    {
      thread_id: ID,
      email_id: ID,
      start: { type: "integer", minimum: 0, description: "Where to go on in that email's text, as its cut says." },
    },
    ["thread_id"],
    {
      readsOutside: true,
      execute: async (input, { db, agentId }) => {
        const threadId = str(input.thread_id);
        const emailId = str(input.email_id);
        const start = typeof input.start === "number" ? input.start : 0;
        if (start > 0 && !emailId) return { content: "Give email_id with start.", isError: true };
        if (emailId) {
          const item = await emailOf(reader, emailId);
          if (item?.threadId !== threadId) return { content: NO_EMAIL, isError: true };
          if (start > 0 && start >= (item.text ?? "").length)
            return { content: "This email's text ends before that.", isError: true };
          const text = shown(item, EMAIL_CHARS, start);
          return { content: checked(item, text, stranger), data: await linksIn([{ item, text }]) };
        }
        const newest = !UUID.test(threadId)
          ? []
          : await db
              .select()
              .from(agentMailItems)
              .where(and(reader.which, eq(agentMailItems.threadId, threadId)))
              .orderBy(desc(agentMailItems.at), desc(agentMailItems.id))
              .limit(THREAD_EMAILS);
        if (newest.length === 0) return { content: "There is no such thread here.", isError: true };
        const max = Math.max(1000, Math.min(EMAIL_CHARS, Math.floor(THREAD_CHARS / newest.length)));
        const thread = newest.reverse().map((item) => ({ item, text: shown(item, max) }));
        const emails = thread.map(({ item, text }) => checked(item, text, stranger));
        const aside = tellsAside ? await setAside(db, agentId, eq(agentMailItems.threadId, threadId)) : null;
        return { content: [...emails, ...(aside ? [aside] : [])].join("\n\n"), data: await linksIn(thread) };
      },
    },
  );

  const files = o.artifacts;
  const attachment = files
    ? make(
        "attachment",
        "Save one attachment of an email to your own address as a file (returns the file's id and what is in it).",
        { email_id: ID, attachment_id: ID },
        ["email_id", "attachment_id"],
        {
          readsOutside: true,
          execute: async (input, ctx) => {
            const item = await emailOf(reader, str(input.email_id));
            const mail = agentMailFor(ctx.orgId);
            const [got] = item?.addressId
              ? await ctx.db
                  .select({ inboxId: agentAddresses.inboxId, address: agentAddresses.address })
                  .from(agentAddresses)
                  .where(eq(agentAddresses.id, item.addressId))
              : [];
            const has = item?.direction === "in" && item.attachments.some((a) => a.id === str(input.attachment_id));
            if (!mail || !has || !item.providerEmailId || !got?.inboxId)
              return { content: "There is no such file here.", isError: true };
            if (await isGone(ctx.db, item))
              return { content: "Its files are gone with the address it was sent to.", isError: true };
            try {
              // Not held here, whatever the mail service still thinks of it.
              const file = await mail.attachment(got.inboxId, item.providerEmailId, str(input.attachment_id), {
                suspicious: true,
              });
              return await saveMailAttachment(files, ctx, file, got.address);
            } catch (error) {
              return fileFailure(error);
            }
          },
        },
      )
    : null;

  // ── Sending ──────────────────────────────────────────────────────────────

  /** What each call checked would send, for its card. */
  const planned = new Map<string, Planned & { files: MailPreviewFile[] }>();
  const callOf = ({ email_id, to, cc, bcc, subject, body, file_ids }: Record<string, unknown>) =>
    JSON.stringify([email_id, to, cc, bcc, subject, body, file_ids]);
  /**
   * What it attaches beside a picture of `taken` bytes; a string: why it can't. Whoever is outside hears nothing of a
   * file they name.
   */
  const toAttach = (input: Record<string, unknown>, ctx: ToolContext, taken = 0) =>
    files ? filesToAttach(files, ctx, input, AGENT_MAIL_FILES_MAX_BYTES - taken, stranger) : [];
  const words = (input: Record<string, unknown>) => signed(str(input.body), signer, ownLines(signature));

  /** `ctx`: the call's own, whose card says word for word what leaves, whatever the names and the settings are by now. */
  const plan = async (
    verb: "send" | "reply",
    input: Record<string, unknown>,
    ctx?: ToolContext,
  ): Promise<Planned | string> => {
    const card = ctx && (await cardMail(ctx));
    const rest = {
      cc: list(input.cc),
      bcc: list(input.bcc),
      text: card?.body ?? words(input),
      ...(card && { signature: card.signature ?? null }),
    };
    if (verb === "send")
      return {
        addressId: address.id,
        from: address.address,
        to: list(input.to),
        subject: oneLine(stripInvisible(str(input.subject)), 500),
        answers: null,
        ...rest,
      };
    const email = await emailOf(reader, str(input.email_id));
    if (email?.direction !== "in" || !email.addressId || !email.fromAddress) return NO_EMAIL;
    if (await isGone(reader.ctx.db, email)) return STOPPED.address_gone;
    // From the address they wrote to, which may be one the agent had before.
    const [own] = await reader.ctx.db
      .select({ address: agentAddresses.address })
      .from(agentAddresses)
      .where(eq(agentAddresses.id, email.addressId));
    return {
      addressId: email.addressId,
      from: own?.address ?? address.address,
      to: [email.fromAddress],
      subject: oneLine(`Re: ${withoutReplyPrefix(email.subject ?? "")}`, 500),
      answers: email,
      ...rest,
    };
  };

  /**
   * The picture an email carries and its bytes: its card's, or one drawn now for the first email of a conversation that
   * has one.
   */
  const pictureOf = async (db: ToolContext["db"], email: Planned) => {
    if (email.signature !== undefined) return { picture: email.signature, size: 0 };
    const { answers } = email;
    const later = answers?.threadId ? await carriedPicture(db, answers.threadId) : false;
    // Its words say all that the picture does: an email never fails for the want of one.
    const drawn = signature && !later ? await pictureFor(db, signer, signature).catch(() => null) : null;
    return drawn ?? { picture: null, size: 0 };
  };

  const checkCall =
    (verb: "send" | "reply") =>
    async (input: Record<string, unknown>, ctx: ToolContext): Promise<CallCheck> => {
      const now = new Date();
      const email = await plan(verb, input, ctx);
      if (typeof email === "string") return refuse(email);
      const recipients = everyone(email);
      if (!plainLines(str(input.body)).trim()) return refuse("Write the email in body.");
      if (email.to.length === 0) return refuse("Give at least one address in to.");
      const invalid = recipients.find((a) => !isEmailAddress(a) || plainLines(stripInvisible(a)) !== a);
      if (invalid) return refuse(`"${oneLine(invalid, 80)}" is not an email address.`);
      if (recipients.length > RECIPIENTS_MAX) return refuse(`An email goes to at most ${RECIPIENTS_MAX} people.`);
      // It may have joined the run of somebody who is still here, which `senderLeft` says nothing of.
      const { answers } = email;
      const memberId = mailFed(authority) && !ctx.approved && answers?.internal ? answers.memberId : null;
      if (memberId && (await mailWriterLeft(ctx.db, ctx.orgId, { memberId }))) return refuse(WRITER_LEFT);
      const stopped = await sendStopped(ctx.db, { addressId: email.addressId, recipients, tellsTeam }, now);
      if (stopped) return refuse(stopped.message);
      const limit = await sendLimitReached(ctx.db, ctx, recipients, now);
      if (limit) return refuse(limit);
      if (ctx.approvalId && answers && (await answeredSince(ctx.db, ctx.approvalId, answers, stranger)))
        return refuse(ANSWERED_SINCE);
      const threadId = answers?.threadId;
      if (threadId) {
        if (await saysTheSame(ctx.db, threadId, email.to[0] ?? "", email.text, fileIdsOf(input)))
          return refuse("You just sent these same words in this conversation. Don't repeat them.");
        // Where nothing asks a person, waiting is the only brake.
        const alone = !ctx.approved && !stranger && authority?.kind !== "person";
        if (alone && (await answersTooFast(ctx.db, threadId, now)) && (await level(ctx)) === "never")
          return refuse(TOO_FAST);
      }
      const { picture, size } = await pictureOf(ctx.db, email);
      // Once approved, `execute` holds them to what the card named.
      const attached = ctx.approved ? [] : await toAttach(input, ctx, size);
      if (typeof attached === "string") return refuse(attached);
      planned.set(callOf(input), { ...email, signature: picture, files: cardFiles(attached) });
      return { ok: true };
    };

  /**
   * What goes out with nobody asked: an answer to who wrote, or a person's own request to someone they know. A
   * stranger's run is asked first whether it may hold something from inside (`holdsInside`, by the gateway). Never an
   * email with files: what is in them shows in no word of it, so a person sees which ones leave.
   */
  const asksNobody = (verb: "send" | "reply") => async (input: Record<string, unknown>) => {
    const { ctx } = reader;
    if (fileIdsOf(input).length > 0) return false;
    if ((await level(ctx)) === "always") return false;
    const email = await plan(verb, input);
    if (typeof email === "string") return false;
    if (mailFed(authority)) {
      const { answers } = email;
      return (
        answers !== null &&
        (answers.runId === ctx.runId || answers.id === authority.mail.itemId) &&
        email.cc.length + email.bcc.length === 0 &&
        answers.replyTo.every((a) => a === answers.fromAddress) &&
        !(answers.threadId && (await answersTooFast(ctx.db, answers.threadId, new Date())))
      );
    }
    return (
      authority?.kind === "person" &&
      !authority.answerOnly &&
      !(await runReadOutsideById(ctx.db, ctx.orgId, ctx.runId)) &&
      (await known(ctx.db, ctx, everyone(email)))
    );
  };

  const describe = (verb: "send" | "reply") => (input: Record<string, unknown>) => {
    const email = planned.get(callOf(input));
    const to = email ? everyone(email).join(", ") : list(input.to).join(", ");
    const subject = email?.subject ?? str(input.subject);
    const original = email?.answers;
    return {
      title: `${verb === "reply" ? "Reply by email to" : "Send email to"} ${to}: "${oneLine(subject, 120)}"${withFilesWords(email?.files ?? [])}`,
      detail: mailDetail({
        from: email?.from ?? address.address,
        to: email?.to ?? list(input.to),
        cc: email?.cc ?? list(input.cc),
        bcc: email?.bcc ?? list(input.bcc),
        subject,
        body: email?.text ?? words(input),
        original: original ? { subject: original.subject ?? "", from: original.fromAddress } : null,
        files: email?.files ?? [],
        signature: email?.signature ?? undefined,
      }),
    };
  };

  const execute = (verb: "send" | "reply") => async (input: Record<string, unknown>, ctx: ToolContext) => {
    const email = await plan(verb, input, ctx);
    if (typeof email === "string") return { content: email, isError: true };
    const { picture, size } = await pictureOf(ctx.db, {
      signature: planned.get(callOf(input))?.signature,
      ...email,
    });
    const result = await sendOwnEmail(
      ctx.db,
      {
        orgId: ctx.orgId,
        agentId: ctx.agentId,
        runId: ctx.runId,
        // What it sends too: a model server that names calls by their place gives two emails of a run one id.
        key: sha256(JSON.stringify([holderIdOf(ctx), ctx.toolUseId ?? crypto.randomUUID(), verb, callOf(input)])),
        approvalId: ctx.approvalId,
        tellsTeam,
      },
      { ...email, signature: picture },
      () => toAttach(input, ctx, size),
    );
    // Refused too: one the provider turned down is in Sent.
    await publishListChanged(o.pubsub, ctx.orgId, "email");
    return said(result, email);
  };

  const sender = (verb: "send" | "reply"): Pick<ToolDefinition, "execute"> & Partial<ToolDefinition> => ({
    sensitive: true,
    repeats: true,
    asksNobody: asksNobody(verb),
    checkCall: checkCall(verb),
    describe: describe(verb),
    execute: execute(verb),
  });
  const attachable = files ? { file_ids: fileIdsArg(AGENT_MAIL_FILES_MAX_BYTES) } : {};
  const reply = make(
    "reply",
    `Answer one email that reached your own address. It goes to whoever wrote it, from the address they wrote to.${o.closed}`,
    { email_id: ID, body: BODY, cc: PEOPLE, bcc: PEOPLE, ...attachable },
    ["email_id", "body"],
    sender("reply"),
  );
  const send = make(
    "send",
    `Write a new email from your own address. To answer one, use mail_own_reply.${o.closed}`,
    {
      to: PEOPLE,
      cc: PEOPLE,
      bcc: PEOPLE,
      subject: { type: "string", minLength: 1, maxLength: 500 },
      body: BODY,
      ...attachable,
    },
    ["to", "subject", "body"],
    sender("send"),
  );

  if (reads === "nothing") return [send];
  return [...(reads === "thread" ? [] : [search]), read, ...(attachment ? [attachment] : []), reply, send];
}

const level = (ctx: ToolContext) => approvalsLevelOf(ctx.db, ctx.orgId, ctx.agentId);

/** An email for the model with what its checks found above it; the agent's own as it is. */
const checked = (item: AgentMailItem, text: string, stranger = false) =>
  item.direction === "in" ? `${stranger ? checksForYou(checksLine(item)) : checksLine(item)}\n${text}` : text;

/** A search result: enough of the text to hold a code. */
const snippet = (item: AgentMailItem) => {
  const text = withoutHalfLink(oneLine(item.text ?? "", SNIPPET_CHARS));
  return item.direction === "in"
    ? untrustedBlock("email", mailLines({ ...item, text }))
    : shown({ ...item, text }, SNIPPET_CHARS);
};

function said(result: SendResult, email: OwnEmail): ToolOutput {
  const to = everyone(email).join(", ");
  if (result.state === "sent") return { content: `Sent "${oneLine(email.subject, 120)}" to ${to}.` };
  if (result.state === "later")
    return { content: "The email could not leave yet. It goes out by itself shortly. Do not send it again." };
  return { content: result.message, isError: true, ...(result.sentId && { data: { sentId: result.sentId } }) };
}

function fileFailure(error: unknown): ToolOutput {
  if (error instanceof FileTooLargeError)
    return { content: "The file is too large to open (10 MB at most).", isError: true };
  if (error instanceof AgentMailError && error.code === "email_blocked")
    return { content: "The file has a virus, so it can't be opened.", isError: true };
  if (error instanceof MailError || error instanceof MailAuthError)
    return { content: "The file can't be opened right now. Try again later.", isError: true };
  throw error;
}
