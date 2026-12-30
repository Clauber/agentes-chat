/**
 * A file open on its page (ADR 0339), from a server that answers with that file alone, for the tests of what the page
 * of each kind shows and does. A file that imports it follows `render.tsx`'s rules, and mocks what the page is made of
 * before it opens one.
 */
import type { ArtifactContent, ArtifactDetail } from "@agenteschat/client";
import { seedState, settle, show } from "./render";

export type Server = Parameters<NonNullable<NonNullable<Parameters<typeof show>[1]>["server"]>>[0];

/** An upload as it is kept: its name, its type and, for one made of them, its words. */
export const upload = (name: string, contentType: string, text = "", size = text.length) =>
  ({ kind: "file", name, contentType, size, text }) as ArtifactContent;

/** A file of João's that the whole workspace sees, kept in the Drive. */
export const fileOf = (content: ArtifactContent, more: Partial<ArtifactDetail> = {}) => {
  const by = { type: "person" as const, id: "u-joao" };
  return {
    id: "a-file",
    kind: content.kind,
    title: content.kind === "file" ? content.name : "Plan",
    version: 1,
    shownVersion: 1,
    inDrive: true,
    createdBy: by,
    updatedBy: by,
    updatedAt: "2026-10-12T13:00:00.000Z",
    audience: { kind: "workspace" },
    content,
    ...more,
  } as unknown as ArtifactDetail;
};

/** Opens it, or at a message of its conversation. `mayAdd`: whether I may add files to this workspace. */
export async function openFile(
  what: ArtifactDetail | (() => ArtifactDetail),
  { mayAdd = true, server, ...at }: { focusId?: string; mayAdd?: boolean; server?: (api: Server) => void } = {},
) {
  const { DocumentViewer } = await import("../src/features/files/DocumentViewer");
  const state = seedState();
  const [org] = state.me?.organizations ?? [];
  if (!mayAdd && org) Object.assign(org, { role: "member", permissions: [] });
  await show(<DocumentViewer id="a-file" {...at} />, {
    state,
    server: (api) => {
      api.artifacts.get = async () => (typeof what === "function" ? what() : what);
      server?.(api);
    },
  });
  await settle(12);
}
