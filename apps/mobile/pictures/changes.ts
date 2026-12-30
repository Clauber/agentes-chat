import type { ApiClient } from "@agenteschat/client";
import { type FakeState, seedState } from "../../web/test/fake-api";
import { openThreads, withMessageChanges } from "../../web/test/fakes/message-changes";

/**
 * #releases: a message of each kind that was edited or deleted, mine and others', and what a deleted one leaves in a
 * forward, a reply and a quoted passage.
 */
export const RELEASES_ID = "00000000-0000-4000-8000-0000000000c4";

export function messageChanges(state: FakeState) {
  // A server that says this one also takes edits and deletes (`useTakesMessageChanges`).
  if (state.me) state.me.user.aiSharing = true;
  const { messages, messageVersions } = withMessageChanges(seedState());
  state.channels.push({
    id: RELEASES_ID,
    name: "releases",
    topic: "What goes out, and when",
    visibility: "public",
    isMember: true,
    createdAt: messages[0]?.createdAt ?? "",
  });
  state.channelMembers[RELEASES_ID] = state.channelMembers[state.channels[0]?.id ?? ""] ?? [];
  const last = messages.at(-1);
  if (!last) return;
  const gone = { messageId: "gone", author: { type: "person" as const, id: null }, authorName: "", deleted: true };
  const copies = [
    { id: "gone-forward", body: "For whoever is on call.", meta: { forwarded: { ...gone, body: "", createdAt: "" } } },
    { id: "gone-reply", body: "Same here.", meta: { replyTo: { ...gone, threadId: null, excerpt: "" } } },
    {
      id: "gone-passage",
      body: "> The old gateway stays on until Friday.\n\nIs this still the plan?",
      meta: {
        quotes: [{ text: "The old gateway stays on until Friday.", source: { ...gone, kind: "message" as const } }],
      },
    },
  ].flatMap((copy, i) =>
    (["u-joao", last.author.id] as const).map((id, j) => ({
      ...last,
      ...copy,
      id: `${copy.id}-${j}`,
      author: { type: "person" as const, id },
      createdAt: new Date(Date.parse(last.createdAt) + (i * 2 + j + 1) * 1000).toISOString(),
    })),
  );
  state.messages.push(...[...messages, ...copies].map((m) => ({ ...m, channelId: RELEASES_ID })));
  state.messageVersions = messageVersions ?? {};
}

export const messageChangesApi = (api: ApiClient) => void openThreads(api);
