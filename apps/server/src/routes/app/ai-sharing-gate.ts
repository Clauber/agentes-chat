import { requireAiSharing, withSharingAsked } from "@agenteschat/engine";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { type AppDeps, type AppEnv, requireSession } from "./context";

/*
 * What a phone sends to agents waits for the person's yes (ADR 0346).
 *
 * Only an app that asks for it is held: the phone's and the watch's builds that carry the question say so with
 * `X-Agentes-Sharing: 1` on every request. The web, the desktop app and the builds from before the question don't, and
 * go on as they were.
 *
 * Two places refuse with `requireAiSharing` (403 `ai.sharing`), and a live file's socket only reads (`realtime/live.ts`):
 * - the engine, for what is said in a conversation (a message, a recording, an edit, a call): it knows whether an agent
 *   is there, since one between people alone never asks;
 * - `HELD` below, for what goes to agents wherever it is written: a task, a routine, a skill, a page of the wiki.
 *
 * A route that takes a person's words is in `HELD`, or in the list of `ai-sharing-gate.test.ts` with why it isn't.
 */

type Json = Record<string, unknown>;
/** Held always, or only when the body says so. */
type Held = true | ((body: Json) => boolean);

/** The body has something in one of these fields (`a.b`: inside `a`). */
const says =
  (...fields: string[]): Held =>
  (body) =>
    fields.some((field) => {
      const value = field.split(".").reduce<unknown>((at, key) => (at as Json | null | undefined)?.[key], body);
      return Array.isArray(value) ? value.length > 0 : typeof value === "string" && value.trim() !== "";
    });

/** Under `/api/app/organizations/{orgId}`. */
export const HELD: Record<string, Held> = {
  // Agents: what they are told to be, to do and to know.
  "PATCH ": says("context"),
  "PATCH /settings": says("context"),
  "POST /agents": true,
  // One that thinks in its own program (ADR 0357): the same words, and what people write to it goes to an AI.
  "POST /external-agents": true,
  "PATCH /agents/{agentId}": says("name", "role", "instructions"),
  "PUT /agents/{agentId}/notebook": true,
  // What stands under an agent's emails: the judge reads it before it is saved.
  "PATCH /agents/{agentId}/email/settings": says("signature.line", "signature.text"),
  "POST /agents/{agentId}/email/signature/pictures": true,
  "PATCH /email": says("signature.line", "signature.text"),
  "POST /email/signature/pictures": true,
  "PATCH /team-proposals/{messageId}/agents/{handle}": true,
  "POST /agent-packages/{messageId}": true,
  "POST /team/channel-move": says("reason"),
  "POST /imports": true,
  "POST /imports/files": true,
  "POST /first-agents": true,
  "POST /first-agents/start": true,
  "PUT /first-delivery": true,
  "PUT /me/right-hand-approvals": says("guidance"),
  "POST /runs/{runId}/cancel": says("reason"),
  "POST /context-items": true,
  "PATCH /context-items/{itemId}": says("title", "content"),
  "PATCH /memories/{memoryId}": says("title", "text"),
  "POST /right-hand/instructions": says("text"),
  "POST /messages/{messageId}/correction": true,
  "POST /proposals/{proposalId}/accept": says("text"),
  "POST /proposals/{proposalId}/refuse": says("text"),
  "PUT /me/status": says("status.text"),
  // Answers to an agent.
  "POST /questions/{questionId}/answer": true,
  "POST /questions/{questionId}/location": true,
  "POST /choices/{artifactId}/answer": true,
  "POST /artifacts/{artifactId}/reply": true,
  "PUT /blocks/{artifactId}/state": true,
  "POST /approvals/decide": says("reason"),
  "POST /approvals/{approvalId}/approve": says("reason"),
  "POST /approvals/{approvalId}/refuse": says("reason"),
  "POST /browser/handoffs/{handoffId}/done": says("note"),
  "POST /browser/handoffs/{handoffId}/failed": says("note"),
  // The conversation itself, handed to a model.
  "POST /channels/{channelId}/summary": true,
  "POST /messages/{messageId}/answer-now": true,
  "POST /channels/{channelId}/meetings": true,
  "POST /meetings/{meetingId}/again": true,
  "POST /channels": says("topic"),
  "PATCH /channels/{channelId}": says("topic"),
  // Work.
  "POST /issues": true,
  "PATCH /issues/{issueId}": says("title", "description", "criteria"),
  "POST /issues/{issueId}/ask-agent": true,
  "POST /messages/{messageId}/issue": true,
  "PUT /calls/{callId}/recap/tasks": true,
  "POST /missions": true,
  "POST /missions/{missionId}/messages": true,
  "POST /missions/{missionId}/close": says("note"),
  "POST /missions/{missionId}/commands/retry": says("command", "commands"),
  "POST /missions/{missionId}/reviews/{reviewId}/approve": says("note"),
  "POST /missions/{missionId}/reviews/{reviewId}/changes": says("note"),
  "POST /missions/{missionId}/deliveries/{deliveryId}/changes": true,
  "POST /code-sessions": true,
  "PUT /code-sessions/{sessionId}/file": true,
  "POST /coding-tasks/{id}": says("prompt"),
  "POST /routines": true,
  "PATCH /routines/{routineId}": says("name", "prompt"),
  "POST /routines/parse-schedule": true,
  "POST /routines/parse-rule": true,
  "POST /reminders": true,
  "POST /team-week/{messageId}": says("text"),
  "POST /calendar/events": true,
  "PATCH /calendar/events/{eventId}": says("title", "description", "location"),
  "POST /skills": true,
  "PATCH /skills/{skillId}": says("body", "description"),
  "POST /skills/import": true,
  "POST /skills/draft": true,
  "POST /skills/drafted": true,
  "POST /skills/{skillId}/rewrite": true,
  "POST /skills/{skillId}/proposal": true,
  "PUT /skills/{skillId}/text": true,
  "POST /skill-changes/{changeId}/approve": says("text.description", "text.body"),
  "POST /dashboards": says("about"),
  "PATCH /dashboards/{dashboardId}": says("about"),
  "POST /dashboards/{dashboardId}/widgets": says("prompt"),
  "POST /dashboards/{dashboardId}/widgets/test": says("prompt"),
  "PATCH /widgets/{widgetId}": says("prompt"),
  "POST /widgets/{widgetId}/change": true,
  // Files and pages, which agents read. One sent in a conversation goes by who is there (`IN_CHANNEL`).
  "POST /artifacts/{artifactId}/files": true,
  "POST /artifacts/{artifactId}/versions": true,
  "POST /artifacts/{artifactId}/assets": true,
  "POST /artifacts/{artifactId}/live/ask": true,
  "POST /artifacts/{artifactId}/live/versions": says("note"),
  "POST /live-files": true,
  "POST /wiki/pages": true,
  "PUT /wiki/pages/{slug}": true,
  "POST /wiki/pages/{slug}/append": true,
  "PUT /wiki/pages/{slug}/replaced": says("part"),
  "POST /wiki/save": true,
  "POST /wiki/import": true,
  "POST /wiki/git-sync/conflicts/{conflictId}": says("body"),
};

/**
 * Files that may be a conversation's: held where an agent is, and always when they go to the Drive (no `channelId`). A
 * whole file sent as a form is held by its own route, which caps the body before anything reads it.
 */
export const IN_CHANNEL = new Set(["POST /artifacts", "POST /uploads"]);

const BASE = "/api/app/organizations/";
const matchers = [...Object.keys(HELD), ...IN_CHANNEL].map((route) => {
  const [method = "", path = ""] = route.split(" ");
  return { route, method, path: new RegExp(`^${path.replace(/\{\w+\}/g, "[^/]+")}$`) };
});

/** The route of `HELD` or `IN_CHANNEL` this request is, and its workspace. */
export function heldRoute(method: string, pathname: string) {
  if (!pathname.startsWith(BASE)) return null;
  const [orgId = "", ...rest] = pathname.slice(BASE.length).split("/");
  const path = rest.length > 0 ? `/${rest.join("/")}` : "";
  const found = matchers.find((m) => m.method === method && m.path.test(path));
  return found ? { route: found.route, orgId } : null;
}

export const asksFirst = (headers: Headers) =>
  headers.get("x-agentes-client") === "mobile" && headers.get("x-agentes-sharing") === "1";

/** The body as the route will read it: Hono keeps what was parsed. One that can't be read is the route's to refuse. */
const jsonOf = (c: Context) =>
  c.req.json<unknown>().then(
    (body) => (body && typeof body === "object" ? (body as Json) : {}),
    (): Json => ({}),
  );

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Marks what an app that asks sends (`withSharingAsked`), and holds what goes to agents until the person's yes. */
export function aiSharingGate(deps: AppDeps) {
  const session = requireSession(deps.auth);
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!asksFirst(c.req.raw.headers)) return next();
    return withSharingAsked(true, async () => {
      const held = heldRoute(c.req.method, c.req.path);
      if (!held) return next();
      return session(c, async () => {
        const userId = c.get("user").id;
        if (IN_CHANNEL.has(held.route)) {
          const { channelId } = await jsonOf(c);
          const at =
            typeof channelId === "string" && UUID.test(channelId) ? { orgId: held.orgId, channelId } : undefined;
          await requireAiSharing(deps.db, userId, at);
        } else {
          const when = HELD[held.route];
          if (when === true || when?.(await jsonOf(c))) await requireAiSharing(deps.db, userId);
        }
        await next();
      });
    });
  });
}
