import {
  AGENT_EMAIL_FILTERS,
  AGENT_EMAIL_STATES,
  AGENT_EMAIL_WRITERS,
  addSignaturePicture,
  EMAIL_SEARCH_TEXTS,
  EMAIL_WRITER_RULES_MAX,
  emailSignaturePicture,
  getAgentEmail,
  getWorkspaceEmail,
  listAgentEmail,
  markAgentEmailRead,
  markAgentEmailUnread,
  markAllAgentEmailRead,
  openEmailFile,
  previewSignature,
  readAgentEmailThread,
  readHeldEmail,
  releaseHeldEmail,
  SIGNATURE_REFUSALS,
  type SignatureChecks,
  setAgentEmailSpam,
  updateAgentEmail,
  updateWorkspaceEmail,
  ValidationError,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { imageFile } from "../../http/image-file";
import {
  type AppDeps,
  attachmentHeaders,
  body,
  createAppRouter,
  errors,
  json,
  noContent,
  OrgParams,
  requireSession,
  security,
} from "./context";

const tags = ["Agent email"];
const AgentParams = OrgParams.extend({ agentId: z.uuid() });
const ThreadParams = AgentParams.extend({ threadId: z.uuid() });
const ItemParams = ThreadParams.extend({ itemId: z.uuid() });
/** Of an answer that was read: what came in after it stays unread. */
const ReadBody = body(z.object({ asOf: z.iso.datetime().optional() }));
/** Held emails one person opens, and lets out, and files: each asks the email provider, whose calls every workspace shares. */
const ASKED_OF_PROVIDER = { limit: 60, windowMs: 10 * 60_000 };
const OFF = "404 `agent_mail.off` where agents have no email.";
const WHO = `Only who edits the agent (its owner, its editors, who manages it): 403 for anyone else. ${OFF}`;

const Line = z.string().max(60).nullable().openapi({ description: "A line of the person's own, under the picture." });
const PictureId = z
  .string()
  .max(100)
  .openapi({ description: "What `signature/pictures` answered, of this workspace." });
/** The same as `AgentSignature` in packages/client. */
const Signature = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("made"),
      background: z.union([z.enum(["color", "light", "day", "night"]), z.object({ photo: PictureId })]),
      logo: z.boolean(),
      line: Line,
    }),
    z.object({ kind: z.literal("picture"), picture: PictureId, line: Line }),
    z.object({
      kind: z.literal("text"),
      text: z.string().max(120).nullable().openapi({ description: "At most 2 lines." }),
    }),
  ])
  .openapi("AgentSignature", {
    description:
      "What stands under an agent's emails: a picture the server makes of the agent (`made`), an uploaded one, or words alone. The picture goes with the first email of a conversation. The line that says it is an AI goes with every one and is no part of this.",
  });

/** A picture's bytes. */
export const PictureFile = {
  description: "The picture",
  content: {
    "image/png": { schema: z.string().openapi({ format: "binary" }) },
    "image/jpeg": { schema: z.string().openapi({ format: "binary" }) },
  },
};

export const SignatureShown = z
  .object({
    picture: z.string().nullable().openapi({ description: "Its address, 800 by 200 px, shown at half; null: none." }),
    lines: z.array(z.string()).openapi({ description: "The person's own words under it." }),
    ai: z.string().openapi({
      description: "The last line, which says it is an AI: after the agent's name where the picture doesn't have it.",
    }),
  })
  .openapi("SignatureShown");

const PictureBody = body(
  z.object({
    imageBase64: z.string().min(1).max(7_500_000).openapi({ description: "The image, up to 5 MB, in base64." }),
    contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    x: z.number().min(0).max(1).openapi({ description: "The point it is cut around, from its left edge." }),
    y: z.number().min(0).max(1).openapi({ description: "The same from its top." }),
    use: z.enum(["picture", "photo"]).openapi({
      description: "`picture`: the signature itself. `photo`: what stands behind an agent made for it.",
    }),
  }),
);
const CHECKED = `What a person wrote or uploaded is checked before it is saved: 422 \`agent_mail.signature_refused\` with \`reason\` (${SIGNATURE_REFUSALS.map((r) => `\`${r}\``).join(", ")}), 503 \`agent_mail.signature_unchecked\` when nothing can check it now.`;
const checked = {
  422: errorResponse("A signature that may not be saved (`agent_mail.signature_refused`)"),
  503: errorResponse("Nothing can check it now (`agent_mail.signature_unchecked`)"),
};
/** For one person. A preview is some 50 ms of drawing here, asked as they choose; an upload is that and a look by the judge. */
const PREVIEWS = { limit: 120, windowMs: 60_000 };
const UPLOADS = { limit: 30, windowMs: 3600_000 };

const State = z.enum(AGENT_EMAIL_STATES).openapi("AgentEmailState", {
  description: "`creating`: its inbox is being made. `failed`: it couldn't be made; turning it on tries again.",
});

const Thread = z
  .object({
    id: z.uuid(),
    name: z.string().nullable(),
    address: z.string().openapi({ description: "Who it is with." }),
    subject: z.string(),
    snippet: z.string().openapi({
      description:
        "The start of its newest email in the folder of `filter`, as `at` and `lastIsOurs` are that one's. Empty for a held one.",
    }),
    at: z.string(),
    lastIsOurs: z.boolean(),
    unread: z.boolean().openapi({
      description: "An email came into that folder that the person asking hasn't read, or they marked it unread.",
    }),
    files: z.number().int(),
    state: z.enum(["waiting", "held", "not_answered", "failed"]).nullable().openapi({
      description:
        "`waiting`: something in it waits for a person's approval or answer. `held`: an email in it was set aside unread, as spam or unsafe. `failed`: the agent's last email didn't arrive, which in `sent` is said before the others. `not_answered`: the last one that came in got no answer.",
    }),
    reason: z.string().nullable().openapi({ description: "Why, as a code; null while waiting." }),
    mine: z.boolean().optional().openapi({
      description: "Only while `waiting`: whether what waits in it is for the person asking to decide or answer.",
    }),
  })
  .openapi("AgentEmailThread");

const AsOf = z.string().openapi({
  description: "How far this answer goes. Given back as the `asOf` of a read, email that came in later stays unread.",
});

const Item = z
  .object({
    id: z.uuid(),
    direction: z.enum(["in", "out"]),
    fromName: z.string().nullable(),
    fromAddress: z.string(),
    to: z.array(z.string()),
    cc: z.array(z.string()),
    at: z.string(),
    text: z.string().nullable().openapi({ description: "Plain text; null while held." }),
    unread: z.boolean().openapi({ description: "It came in since the person asking last read the conversation." }),
    releasable: z.boolean().optional().openapi({ description: "Only while held: whether `release` can let it out." }),
    state: z.string().openapi({
      description:
        "`received`, `held`; an email of the agent's: `sending`, `sent`, `delivered`, `bounced`, `complained`, `failed`.",
    }),
    reason: z.string().nullable(),
    attachments: z.array(
      z.object({
        n: z.number().int().optional().openapi({
          description: "On a file that came in: which of the email's files it is, for `files/{n}`.",
        }),
        id: z.uuid().optional().openapi({ description: "The Drive's, on a file the agent attached." }),
        version: z.number().int().nullable().optional().openapi({
          description: "The version that went; null for a file people edit live.",
        }),
        name: z.string(),
        size: z.number().int(),
      }),
    ),
    sentBy: z
      .union([z.literal("itself"), z.object({ userId: z.string() })])
      .nullable()
      .openapi({ description: "The person who approved it, or `itself`; null for one that came in." }),
    signature: SignatureShown.optional().openapi({
      description: "The picture it left with, whose words are the last paragraph of `text`; absent on one with none.",
    }),
  })
  .openapi("AgentEmailItem");

const QuestionAt = z
  .object({ id: z.uuid(), channelId: z.uuid(), messageId: z.uuid() })
  .openapi({ description: "A question of the agent's, and where its card waits for an answer." });

const Conversation = Thread.pick({ id: true, subject: true, state: true, reason: true, mine: true, unread: true })
  .extend({
    approvalId: z.uuid().optional().openapi({
      description: "Only while `mine`: the request that has waited longest.",
    }),
    question: QuestionAt.optional(),
    asOf: AsOf,
    items: z.array(Item),
    more: z.boolean().openapi({ description: "It has earlier emails than these." }),
  })
  .openapi("AgentEmailConversation");

const Health = z
  .object({
    status: z.enum(["ok", "warning", "paused"]),
    metric: z.enum(["bounce", "complaint"]).nullable().openapi({ description: "What it is about; null while `ok`." }),
    rate: z.number().openapi({ description: "A share, like `limit`: 0.05 is 5%." }),
    limit: z.number(),
    sent: z.number().int().openapi({ description: "The emails the rate is of." }),
    resumesAt: z.string().nullable(),
  })
  .openapi("AgentEmailHealth", {
    description:
      "How the whole workspace's emails fare. `warning`: too many come back or are reported as spam. `paused`: so many that none of its agents sends until `resumesAt`; receiving goes on.",
  });

const Notice = z.enum(["plan", "workspace_paused", "audience"]).nullable().openapi({
  description:
    "Why it doesn't answer everybody outside, the one that stops the most: work here is paused, its AI plan answers only some people, or it answers only some people itself. More may come: skip one you don't know.",
});

const Settings = z
  .object({
    address: z.string().nullable().openapi({ description: "Null while its address is still on the way." }),
    enabled: z.boolean(),
    state: State,
    writers: z.enum(AGENT_EMAIL_WRITERS).openapi({
      description:
        "Whose emails it reads and answers: `anyone`, `team` (the workspace's members), or `list` (`writerRules`).",
    }),
    writerRules: z.array(z.string()).openapi({ description: "Addresses and `@domains`, lowercased." }),
    health: Health,
    notice: Notice,
    signature: z
      .object({
        own: Signature.nullable().openapi({ description: "The agent's; null while it follows the workspace's." }),
        used: Signature.openapi({ description: "The one its emails have." }),
        locked: z.boolean().openapi({ description: "The workspace keeps one for every agent." }),
      })
      .optional()
      .openapi({ description: "Absent where agents sign with their name alone." }),
  })
  .openapi("AgentEmailSettings");

const Workspace = z
  .object({
    domain: z.string(),
    suffix: z.string().nullable(),
    newAgents: z.boolean().openapi({ description: "Whether a new agent's email starts on." }),
    agents: z.array(
      z.object({ agentId: z.uuid(), address: z.string().nullable(), enabled: z.boolean(), state: State }),
    ),
    health: Health,
    signature: z.object({ default: Signature, own: z.boolean() }).optional().openapi({
      description:
        "What every agent signs with, and whether one may have its own. Absent where they sign with their name alone.",
    }),
  })
  .openapi("WorkspaceEmail");

/** The agents' own email addresses (ADR 0333): what came and went, who may write, and the switches. */
export function agentMailRoutes(deps: AppDeps) {
  const { db, adapters } = deps;
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/email",
      tags,
      security,
      summary: "An agent's email conversations, the newest first",
      description: WHO,
      request: {
        params: AgentParams,
        query: z.object({
          filter: z.enum(AGENT_EMAIL_FILTERS).optional(),
          q: z
            .string()
            .max(200)
            .optional()
            .openapi({
              description: `In names, addresses and subjects, and in the texts of the newest ${EMAIL_SEARCH_TEXTS} emails received and as many sent.`,
            }),
          cursor: z.string().max(200).optional(),
        }),
      },
      responses: {
        200: json(
          z.object({
            threads: z.array(Thread),
            counts: z
              .object({
                waiting: z.number().int(),
                held: z.number().int(),
                unread: z.number().int().openapi({ description: "In the inbox, by the person asking." }),
                all: z.number().int(),
              })
              .openapi({ description: "Of all its conversations, whatever the filter." }),
            asks: z.object({ count: z.number().int(), approvalId: z.uuid(), subject: z.string() }).nullable().openapi({
              description:
                "What waits for the decision of the person asking: in how many conversations, and the request that has waited longest with its conversation's subject.",
            }),
            waits: z
              .object({
                count: z.number().int(),
                questions: z.boolean().openapi({ description: "Some of it is a question of the agent's." }),
                subject: z.string(),
                approvalId: z.uuid().optional(),
                question: QuestionAt.optional(),
              })
              .nullable()
              .openapi({
                description:
                  "`asks` with the agent's questions to the person asking: one of `approvalId` and `question`, whichever has waited longest.",
              }),
            asOf: AsOf,
            nextCursor: z.string().nullable(),
            notice: Notice,
            health: Health,
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await listAgentEmail(db, c.get("user").id, orgId, agentId, c.req.valid("query")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/email/threads/{threadId}",
      tags,
      security,
      summary: "One email conversation of an agent, the oldest email first",
      description: `Its newest 200 emails. It marks nothing read. ${WHO}`,
      request: { params: ThreadParams },
      responses: { 200: json(Conversation), ...errors },
    }),
    async (c) => {
      const { orgId, agentId, threadId } = c.req.valid("param");
      return c.json(await readAgentEmailThread(db, c.get("user").id, orgId, agentId, threadId), 200);
    },
  );

  const on = { db, pubsub: adapters.pubsub };
  const checks: SignatureChecks = {
    judge: deps.extras?.context?.judge,
    jevSet: async () => Boolean((await deps.extras?.jevKey?.view())?.source),
  };
  const mayAsk = async (of: "held-email" | "email-file", userId: string) =>
    (await adapters.rateLimiter.consume(`${of}:${userId}`, ASKED_OF_PROVIDER)).allowed;
  const slowDown = { 429: errorResponse("Too many held emails opened or let out in a short time") };

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/email/read",
      tags,
      security,
      summary: "Mark every conversation in an agent's inbox read, for the person asking alone",
      description: WHO,
      request: { params: AgentParams, body: ReadBody },
      responses: { ...noContent, ...errors },
    }),
    async (c) => {
      await markAllAgentEmailRead(on, c.get("user").id, c.req.valid("param"), c.req.valid("json").asOf);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/email/threads/{threadId}/read",
      tags,
      security,
      summary: "Mark one email conversation of an agent read, for the person asking alone",
      description: WHO,
      request: { params: ThreadParams, body: ReadBody },
      responses: { ...noContent, ...errors },
    }),
    async (c) => {
      await markAgentEmailRead(on, c.get("user").id, c.req.valid("param"), c.req.valid("json").asOf);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/agents/{agentId}/email/threads/{threadId}/read",
      tags,
      security,
      summary: "Mark one email conversation of an agent unread, for the person asking alone",
      description: WHO,
      request: { params: ThreadParams },
      responses: { ...noContent, ...errors },
    }),
    async (c) => {
      await markAgentEmailUnread(on, c.get("user").id, c.req.valid("param"));
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/email/threads/{threadId}/spam",
      tags,
      security,
      summary: "Move an email conversation of an agent to Spam",
      description: `Every email that came in it is held (\`reason\`: \`person\`), and so is later email to this agent from who wrote them. The agent reads none of it. Audited as \`agent.email_spam\`. ${WHO}`,
      request: { params: ThreadParams },
      responses: { 200: json(Conversation), ...errors },
    }),
    async (c) => c.json(await setAgentEmailSpam(on, c.get("user").id, c.req.valid("param"), true), 200),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/agents/{agentId}/email/threads/{threadId}/spam",
      tags,
      security,
      summary: "Undo a move to Spam",
      description: `The emails held for \`person\` are back as they were, with no new run, and who wrote them is no longer held. One held for another reason, or as it came in, stays. ${WHO}`,
      request: { params: ThreadParams },
      responses: { 200: json(Conversation), ...errors },
    }),
    async (c) => c.json(await setAgentEmailSpam(on, c.get("user").id, c.req.valid("param"), false), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/email/threads/{threadId}/items/{itemId}/text",
      tags,
      security,
      summary: "What a held email says",
      description: `For a person who asks to see it: plain text a stranger wrote, never given to an agent. Audited as \`agent.email_held_read\`. ${WHO}`,
      request: { params: ItemParams },
      responses: {
        200: json(z.object({ text: z.string() })),
        ...errors,
        410: errorResponse("The email service no longer keeps it (`agent_mail.held_gone`)"),
        ...slowDown,
      },
    }),
    async (c) => {
      const { id } = c.get("user");
      if (!(await mayAsk("held-email", id))) return apiError(c, 429, "rate_limited", "Slow down");
      const held = await readHeldEmail(db, id, c.req.valid("param"));
      c.header("Cache-Control", "no-store");
      return c.json(held, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/email/threads/{threadId}/items/{itemId}/files/{n}",
      tags,
      security,
      summary: "A file of an email that came in",
      description: `\`n\`: as the conversation says it. Asked of the email service each time and never stored here. Always a download, its type never the sender's word. 400 \`agent_mail.file_too_large\` (\`maxMb\`), 409 \`agent_mail.file_held\` while the email is held, 409 \`agent_mail.file_virus\`. ${WHO}`,
      request: { params: ItemParams.extend({ n: z.coerce.number().int().min(0).max(10_000) }) },
      responses: {
        200: {
          description: "The file",
          content: { "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) } },
        },
        ...errors,
        410: errorResponse("The email service no longer keeps it (`agent_mail.file_gone`)"),
        429: errorResponse("Too many files opened in a short time"),
        503: errorResponse("The email service didn't answer (`agent_mail.service_down`)"),
      },
    }),
    async (c) => {
      const { id } = c.get("user");
      if (!(await mayAsk("email-file", id))) return apiError(c, 429, "rate_limited", "Slow down");
      const { name, data } = await openEmailFile(db, id, c.req.valid("param"));
      return c.body(data, 200, {
        ...attachmentHeaders({ contentType: "application/octet-stream", filename: name }),
        "cache-control": "private, no-store",
      });
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/email/threads/{threadId}/items/{itemId}/release",
      tags,
      security,
      summary: "Let a held email out, for the agent to read and answer like any other",
      description: `\`releasable\` says which ones can be. Safe to repeat: one that is out already answers the same and starts nothing. 409 \`agent_mail.still_held\`: the email service holds it all the same. 409 \`agent_mail.release_off\`: the agent takes no email now. Audited as \`agent.email_released\`. ${WHO}`,
      request: { params: ItemParams },
      responses: {
        200: json(Conversation),
        ...errors,
        410: errorResponse("The email service no longer keeps it (`agent_mail.held_gone`)"),
        ...slowDown,
      },
    }),
    async (c) => {
      const { id } = c.get("user");
      if (!(await mayAsk("held-email", id))) return apiError(c, 429, "rate_limited", "Slow down");
      return c.json(await releaseHeldEmail(on, id, c.req.valid("param")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/email/settings",
      tags,
      security,
      summary: "An agent's email address, whether it is on and who may write to it",
      description: WHO,
      request: { params: AgentParams },
      responses: { 200: json(Settings), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await getAgentEmail(db, c.get("user").id, orgId, agentId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/agents/{agentId}/email/settings",
      tags,
      security,
      summary: "Turn an agent's email on or off, say who may write to it and what it signs with",
      description: `What is left out stays. It holds for every address the agent has. Off keeps the address; on again, email from before stays out. \`enabled: true\` on a \`failed\` address tries again. Of a signature: ${CHECKED} 409 \`agent_mail.signature_locked\` while the workspace keeps one for every agent. Audited as \`agent.email_changed\`. ${WHO}`,
      request: {
        params: AgentParams,
        body: body(
          z.object({
            enabled: z.boolean().optional(),
            writers: z.enum(AGENT_EMAIL_WRITERS).optional(),
            writerRules: z.array(z.string().max(320)).max(EMAIL_WRITER_RULES_MAX).optional(),
            signature: Signature.nullable().optional().openapi({ description: "Null: the workspace's again." }),
          }),
        ),
      },
      responses: {
        200: json(Settings),
        ...errors,
        ...checked,
        422: errorResponse(
          "An entry that is neither an address nor a domain (`agent_mail.rule`), or a signature that may not be saved (`agent_mail.signature_refused`)",
        ),
      },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      try {
        return c.json(
          await updateAgentEmail(db, c.get("user").id, orgId, agentId, c.req.valid("json"), adapters.pubsub, checks),
          200,
        );
      } catch (error) {
        if (error instanceof ValidationError && error.code === "agent_mail.rule")
          return apiError(c, 422, error.code, error.message, error.params);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/email",
      tags,
      security,
      summary: "The workspace's agents' email: its domain, every agent's address and whether new agents get one",
      description: `Needs \`configure\`. ${OFF}`,
      request: { params: OrgParams },
      responses: { 200: json(Workspace), ...errors },
    }),
    async (c) => c.json(await getWorkspaceEmail(db, c.get("user").id, c.req.valid("param").orgId), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/email",
      tags,
      security,
      summary: "Whether new agents get an email address, what agents sign with, and several agents' switch at once",
      description: `\`agentIds\` (or \`all\`) and \`enabled\` go together. \`all\` is every agent of the workspace, archived ones and private ones the answer leaves out too. \`signatureOwn\`: whether an agent may have a signature of its own; off, those there are wait. ${CHECKED} Audited as \`workspace.email_changed\`. Needs \`configure\`. ${OFF}`,
      request: {
        params: OrgParams,
        body: body(
          z.object({
            newAgents: z.boolean().optional(),
            agentIds: z.union([z.literal("all"), z.array(z.uuid()).min(1).max(1000)]).optional(),
            enabled: z.boolean().optional(),
            signature: Signature.optional(),
            signatureOwn: z.boolean().optional(),
          }),
        ),
      },
      responses: { 200: json(Workspace), ...errors, ...checked },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { changed: _, ...email } = await updateWorkspaceEmail(
        db,
        c.get("user").id,
        orgId,
        c.req.valid("json"),
        adapters.pubsub,
        false,
        checks,
      );
      return c.json(email, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/email/threads/{threadId}/items/{itemId}/signature",
      tags,
      security,
      summary: "The picture an email of the agent's left with",
      description: WHO,
      request: { params: ItemParams },
      responses: { 200: PictureFile, ...errors },
    }),
    async (c) => imageFile(await emailSignaturePicture(db, c.get("user").id, c.req.valid("param"))),
  );

  const mayDraw = async (of: "preview" | "picture", userId: string) =>
    (await adapters.rateLimiter.consume(`signature-${of}:${userId}`, of === "preview" ? PREVIEWS : UPLOADS)).allowed;
  const tooMany = { 429: errorResponse("Too many signatures drawn in a short time") };

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/email/signature/preview",
      tags,
      security,
      summary: "An agent's signature as it would leave, its picture as a data address",
      description: `Under the first email of a conversation. Saves nothing and checks nothing. ${WHO}`,
      request: { params: AgentParams, body: body(z.object({ signature: Signature })) },
      responses: { 200: json(SignatureShown), ...errors, ...tooMany },
    }),
    async (c) => {
      const { id } = c.get("user");
      if (!(await mayDraw("preview", id))) return apiError(c, 429, "rate_limited", "Slow down");
      const of = { ...c.req.valid("param"), everyone: false };
      return c.json(await previewSignature(db, id, of, c.req.valid("json").signature), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/email/signature/preview",
      tags,
      security,
      summary: "Every agent's signature as it would leave, drawn for one of them",
      description: `As an agent's own. Needs \`configure\`. ${OFF}`,
      request: { params: OrgParams, body: body(z.object({ signature: Signature, agentId: z.uuid() })) },
      responses: { 200: json(SignatureShown), ...errors, ...tooMany },
    }),
    async (c) => {
      const { id } = c.get("user");
      if (!(await mayDraw("preview", id))) return apiError(c, 429, "rate_limited", "Slow down");
      const { signature, agentId } = c.req.valid("json");
      const of = { ...c.req.valid("param"), agentId, everyone: true };
      return c.json(await previewSignature(db, id, of, signature), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/email/signature/pictures",
      tags,
      security,
      summary: "Upload a picture for an agent's signature, or a photo to stand behind the agent",
      description: `Cut to 4 by 1 around \`x\`, \`y\` and drawn again: nothing else of the file is kept. A signature then names its \`id\`. ${CHECKED} ${WHO}`,
      request: { params: AgentParams, body: PictureBody },
      responses: { 200: json(z.object({ id: PictureId })), ...errors, ...checked, ...tooMany },
    }),
    async (c) => {
      const { id } = c.get("user");
      if (!(await mayDraw("picture", id))) return apiError(c, 429, "rate_limited", "Slow down");
      return c.json(await addSignaturePicture(db, id, c.req.valid("param"), c.req.valid("json"), checks), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/email/signature/pictures",
      tags,
      security,
      summary: "The same for every agent's signature",
      description: `${CHECKED} Needs \`configure\`. ${OFF}`,
      request: { params: OrgParams, body: PictureBody },
      responses: { 200: json(z.object({ id: PictureId })), ...errors, ...checked, ...tooMany },
    }),
    async (c) => {
      const { id } = c.get("user");
      if (!(await mayDraw("picture", id))) return apiError(c, 429, "rate_limited", "Slow down");
      const of = { ...c.req.valid("param"), agentId: null };
      return c.json(await addSignaturePicture(db, id, of, c.req.valid("json"), checks), 200);
    },
  );
  return app;
}
