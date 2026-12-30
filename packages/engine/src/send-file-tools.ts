import { domainToUnicode } from "node:url";
import { and, desc, type Executor, eq, gte, isNull, schema, sql } from "@agenteschat/db";
import { type ArtifactDeps, sentFileOf } from "./artifacts";
import { recordAudit } from "./audit";
import { SENT_DOCUMENT_HINT } from "./connectors/native/types";
import { inAgentOnlyDm } from "./dms";
import { asksAsPersonSql, cardReplyOf, wordsOf } from "./message-origin";
import { fileActorOf } from "./runs";
import type { ToolContext, ToolDefinition, ToolOutput, ToolSource } from "./tools/types";
import { quotedUntrusted } from "./untrusted";
import { addressKey, httpsAddress, linksIn } from "./upload-address";

/** The largest file `send_file_to_url` sends: more than any app's upload address takes for a picture or a video. */
export const SEND_FILE_MAX_BYTES = 100 * 1024 * 1024;
/** How far back a person's message may have given the address. */
const PERSON_WROTE_DAYS = 7;

const SEND_FILE_TOOL = "send_file_to_url";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The host the file would go to, or null for what isn't an https address. */
const hostOf = (url: string) => httpsAddress(url)?.host ?? null;

/**
 * Where this address came from, or null when a file may go there only with a person's yes. Three places count: in
 * this run, a tool whose job is to hand out an upload address (`handsOutUploadAddress`) answered with it, or Composio's
 * own workbench printed it (`composioFileAddresses`); or a person wrote it in this conversation. Any other answer may
 * hold what a stranger wrote (an issue, a comment, a document, a page).
 */
async function addressFrom(
  ctx: Pick<ToolContext, "orgId" | "runId" | "channelId"> & { db: Executor },
  url: string,
): Promise<{ app: string | null } | null> {
  const address = httpsAddress(url);
  if (!address) return null;
  const { agentRunSteps, messages } = schema;
  if (ctx.runId) {
    const [given] = await ctx.db
      .select({ app: sql<string | null>`${agentRunSteps.data}->'data'->'uploadTo'->>'app'` })
      .from(agentRunSteps)
      .where(
        and(
          eq(agentRunSteps.orgId, ctx.orgId),
          eq(agentRunSteps.runId, ctx.runId),
          eq(agentRunSteps.kind, "tool_result"),
          sql`${agentRunSteps.data}->'data'->'uploadTo'->'keys' ? ${addressKey(address)}`,
        ),
      )
      .limit(1);
    if (given) return given;
  }
  const hostIn = (host: string) => sql`strpos(lower(${messages.body}), ${host}) > 0`;
  const wrote = await ctx.db
    .select({ body: messages.body, meta: messages.meta, origin: messages.origin, authorType: messages.authorType })
    .from(messages)
    .where(
      and(
        eq(messages.orgId, ctx.orgId),
        eq(messages.channelId, ctx.channelId),
        isNull(messages.deletedAt),
        asksAsPersonSql(),
        gte(messages.createdAt, new Date(Date.now() - PERSON_WROTE_DAYS * 86_400_000)),
        sql`(${hostIn(address.hostname)} or ${hostIn(domainToUnicode(address.hostname))})`,
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(50);
  // Their own words alone: never a line they quoted, a message they passed on, or an option of a card, whose words are
  // the agent's. What they wrote on a card instead of picking is theirs, whosever words the card held.
  const typed = (m: (typeof wrote)[number]) =>
    cardReplyOf(m.meta)?.others?.filter(Boolean).join("\n") ?? wordsOf(m).typed;
  return wrote.some((m) =>
    linksIn(typed(m))
      .flat()
      .some((a) => a.href === address.href),
  )
    ? { app: null }
    : null;
}

/**
 * Whether this waiting request sends a file where only a person's yes lets it go: an agent that never asks would be
 * refused the same call.
 */
export async function needsYesForAddress(
  db: Executor,
  request: { orgId: string; runId: string; tool: string; connectionId: string | null; params: Record<string, unknown> },
): Promise<boolean> {
  const { orgId, runId } = request;
  if (request.tool !== SEND_FILE_TOOL || request.connectionId) return false;
  const { agentRuns } = schema;
  // The run's own conversation: its card may be in another.
  const [run] = await db
    .select({ channelId: agentRuns.channelId })
    .from(agentRuns)
    .where(and(eq(agentRuns.orgId, orgId), eq(agentRuns.id, runId)));
  return !run || !(await addressFrom({ db, orgId, runId, channelId: run.channelId }, str(request.params.url)));
}

const refused = (content: string): ToolOutput => ({ content, isError: true });

const NOT_AN_ADDRESS = "Only an https:// upload address takes a file.";
const NOT_GIVEN =
  "Not sent: no person wrote this address in this conversation, and no app's tool gave it in this run in a field we know to be for uploads. Calling the same tool again won't change that. Give the file to the app through its own tool: one that takes the file, or another that answers with an upload address. In Composio's workbench, print the upload address alone on its line.";
const OR_A_PERSON =
  'Or a person can write the address here, or set this agent to ask before acting ("Only what is risky"): then this asks them.';
/** Where no person writes: a routine's room, an email thread's, a DM between agents. */
const OR_THEIR_SETTING =
  "No person writes in this conversation, and an address in a routine's instructions doesn't count as theirs. If no tool of the app does it, say that a person can set this agent to ask before acting (\"Only what is risky\"): then this asks them.";

/**
 * `send_file_to_url`: a Drive file the run may read (a picture sent in the chat, a file in the Drive) goes to
 * an https upload address from our server, for apps that take files by an address they hand out (signed storage URLs,
 * form uploads). Every brain has it, the ones that think through the API too, which have no shell. It asks nobody when
 * the address is one a file may go to (`addressFrom`, ADR 0351). Any other waits for a person's yes on a card that says
 * the file's name and the whole host, and an agent that never asks is refused it. `fetch` refuses private addresses and
 * follows no redirect to another host. Each send is in the audit log (`artifact.sent`, with the host).
 */
export function createSendFileToolSource(deps: ArtifactDeps & { fetch: typeof fetch }): ToolSource {
  const toolFor = (ctx: ToolContext): ToolDefinition => ({
    name: SEND_FILE_TOOL,
    description:
      "Send a Drive file you can read (a picture or file someone sent in the chat, a file in the Drive) to an https upload address an app gave you, such as a signed storage URL or a form upload, when that app takes files by address. Use it instead of downloading the file to a computer and uploading it with curl. It goes at once to an address a person wrote in this conversation, or one an app's tool for uploads answered with in this run; any other address (one read in an issue, a document, a page) waits for a person's yes. PUT sends the file as the body (the default); POST sends a form with `fields` first and the file last, under `file_field`. At most 100 MB.",
    scope: "drive:read",
    sensitive: true,
    asksNobody: async (input) => (await addressFrom(ctx, str(input.url))) !== null,
    // What a saved yes covers: only an address a file may go to, never any address.
    ownFiles: async (input) => (await addressFrom(ctx, str(input.url))) !== null,
    async approvers(input, ctx) {
      const host = hostOf(str(input.url));
      if (!host) return { ok: false, message: NOT_AN_ADDRESS };
      try {
        const file = await sentFileOf(deps, fileActorOf(ctx), ctx.orgId, str(input.file_id), SEND_FILE_MAX_BYTES);
        return { ok: true, approvers: null, snapshot: { name: file.name, host, pin: file.pin } };
      } catch (error) {
        return { ok: false, message: `Not sent: ${error instanceof Error ? error.message : String(error)}` };
      }
    },
    // The host alone: the address may carry its signature, and a card is read by everyone in the conversation.
    describe(input) {
      const { name } = (input.snapshot ?? {}) as { name?: string };
      const host = hostOf(str(input.url)) ?? "";
      return { title: `Send ${name ? quotedUntrusted(name, 200) : "a file"} to ${host}`, detail: host };
    },
    inputSchema: {
      type: "object",
      properties: {
        file_id: {
          type: "string",
          minLength: 36,
          maxLength: 41,
          description: `The Drive file's id. ${SENT_DOCUMENT_HINT}`,
        },
        url: {
          type: "string",
          minLength: 9,
          maxLength: 4000,
          description: "The https upload address, as the app gave it.",
        },
        method: { enum: ["PUT", "POST"], description: "PUT (default) or POST, as the app says." },
        content_type: {
          type: "string",
          maxLength: 200,
          description: "PUT's Content-Type when the app signed one; left out: the file's own type.",
        },
        fields: {
          type: "object",
          additionalProperties: { type: "string", maxLength: 4000 },
          description: "POST: the form fields the app gave (a policy, a key, a signature), sent before the file.",
        },
        file_field: { type: "string", maxLength: 100, description: 'POST: the file\'s field name; default "file".' },
      },
      required: ["file_id", "url"],
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const url = str(input.url);
      const host = hostOf(url);
      if (!host) return refused(NOT_AN_ADDRESS);
      const from = await addressFrom(ctx, url);
      if (!from && !ctx.approvedBy)
        return refused(`${NOT_GIVEN} ${(await inAgentOnlyDm(ctx)) ? OR_THEIR_SETTING : OR_A_PERSON}`);
      const app = from?.app;
      try {
        // The version whose name the card showed.
        const { pin } = (input.snapshot ?? {}) as { pin?: string };
        const sent = await sentFileOf(deps, fileActorOf(ctx), ctx.orgId, str(input.file_id), SEND_FILE_MAX_BYTES, pin);
        // ponytail: the file is read whole into memory (the guarded fetch takes bytes, not a stream); fine at 100 MB.
        const file = { ...sent, bytes: await sent.read() };
        const post = input.method === "POST";
        let init: RequestInit;
        if (post) {
          const form = new FormData();
          for (const [k, v] of Object.entries((input.fields ?? {}) as Record<string, string>)) form.append(k, v);
          form.append(str(input.file_field) || "file", new Blob([file.bytes], { type: file.contentType }), file.name);
          const encoded = new Request("https://form.invalid/", { method: "POST", body: form });
          init = {
            method: "POST",
            headers: { "content-type": encoded.headers.get("content-type") ?? "multipart/form-data" },
            body: new Uint8Array(await encoded.arrayBuffer()),
          };
        } else {
          init = {
            method: "PUT",
            headers: { "content-type": str(input.content_type) || file.contentType },
            body: file.bytes,
          };
        }
        const res = await deps.fetch(url, { ...init, redirect: "manual", signal: ctx.signal });
        await res.body?.cancel().catch(() => undefined);
        if (res.status < 200 || res.status >= 300) {
          return refused(
            `${host} answered ${res.status}: the file wasn't taken. Check the address and how the app asks for it.`,
          );
        }
        await recordAudit(ctx.db, {
          orgId: ctx.orgId,
          actor: { type: "agent", id: ctx.agentId },
          action: "artifact.sent",
          target: { type: "artifact", id: str(input.file_id).slice(0, 36) },
          details: { host, name: file.name, size: file.bytes.byteLength, ...(app ? { app } : {}) },
          runId: ctx.runId,
          channelId: ctx.channelId,
        });
        return {
          content: `Sent "${file.name}" to ${host}${app ? ` for ${app}` : ""} (${res.status}).`,
          data: { host, ...(app ? { app } : {}) },
        };
      } catch (error) {
        return refused(`Not sent: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  });
  return { name: "send-file", tools: async (ctx) => [toolFor(ctx)] };
}
