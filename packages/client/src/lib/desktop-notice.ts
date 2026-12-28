import { type NoticeElsewhere, titleFrom } from "./island";

/**
 * What a phone gets pushed (packages/engine push.ts), and so what the desktop app shows while in the background. A
 * kind whose category the person turned off (Settings › Notifications, "Threads you follow" starts off) arrives with
 * `alert: false` and shows nothing.
 */
const NOTICE_KINDS = [
  "mention",
  "dm",
  "thread_reply",
  "agent_reply",
  "agent_question",
  "approval",
  "mission_stopped",
  "routine_failed",
  "run_failed",
  "routine_paused",
  "browser_handoff",
  "secret_request",
  "call_incoming",
  "call_missed",
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
export const isNoticeKind = (kind: string): kind is NoticeKind => (NOTICE_KINDS as readonly string[]).includes(kind);

/** What the desktop app takes of a notification's title and body (`checked`, main_window.rs). */
export const NOTICE_TITLE_MAX = 80;
export const NOTICE_BODY_MAX = 180;
/** Of the title: a long workspace name leaves room for what happened. */
const NOTICE_WORKSPACE_MAX = 40;

export const oneLine = (text: string, max: number) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
};

/** Whether the desktop app tells the system of a notification of a workspace it isn't on. */
export const toldElsewhere = (n: Pick<NoticeElsewhere, "waiting" | "phoneId"> & { kind: string }) =>
  n.waiting || isNoticeKind(n.kind) || Boolean(n.kind === "device.in_use" && n.phoneId);

/**
 * The words of the desktop app's notification of a workspace it isn't on, named after it; null for a kind it doesn't
 * tell. The page says them for the other workspaces of its server, that server itself to an app on another one
 * (`GET /api/notices`).
 */
export function elsewhereWords(
  n: Pick<NoticeElsewhere, "waiting" | "phoneId" | "orgName" | "title" | "body"> & { kind: string },
) {
  if (!toldElsewhere(n)) return null;
  const workspace = oneLine(n.orgName, NOTICE_WORKSPACE_MAX);
  const room = NOTICE_TITLE_MAX - titleFrom("", workspace).length;
  return { title: titleFrom(oneLine(n.title, room), workspace), body: oneLine(n.body, NOTICE_BODY_MAX) };
}
