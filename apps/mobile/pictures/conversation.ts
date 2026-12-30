import { type AgentSkill, type ApiClient, ApiError, type Message, type SecretRequest } from "@agenteschat/client";
import { ADA_ID, ATLAS_ID, type FakeState, NOW, seedDm } from "../../web/test/fake-api";
import { DESIGN_ID } from "./worlds";

const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

/** Ran out of time before anyone answered. */
const expired: SecretRequest = {
  id: "secret-expired",
  agentId: ADA_ID,
  channelId: DESIGN_ID,
  threadId: null,
  messageId: "design-secret",
  requestedForUserId: "u-walter",
  name: "Print shop password",
  purpose: "To send the new cover to print",
  target: { kind: "site", site: "https://print.example.com" },
  username: "design@example.com",
  machineId: null,
  publicKey: null,
  status: "expired",
  expiresAt: ago(60),
  deliveredAt: null,
  removed: true,
};

const said = (id: string, agentId: string, minutes: number, body: string, over: object): Message => ({
  id,
  channelId: DESIGN_ID,
  threadId: null,
  author: { type: "agent", id: agentId },
  body,
  mentionedAgentIds: [],
  agentRunId: null,
  createdAt: ago(minutes),
  ...over,
});

const skill = (name: string, title: string, summary: string) =>
  ({ id: name, name, title, summary, description: summary, ownerUserId: null, enabled: true }) as AgentSkill;

/** What one conversation shows as a person writes in it, reads it back or answers a card. */
export function conversation(state: FakeState) {
  // A server that says this one also takes "Ask once" (`useTakesBlocks`).
  if (state.me) state.me.user.aiSharing = true;
  // A chat with an agent where nobody wrote yet.
  const empty = seedDm(state, { type: "agent", id: ATLAS_ID });
  state.messages = state.messages.filter((m) => m.channelId !== empty);
  state.messages.push(
    said("design-spent", ADA_ID, 95, "The two versions of the cover are ready. The blue one reads better when small.", {
      usage: {
        model: "claude-sonnet-5-5",
        inputTokens: 48_200,
        outputTokens: 1_240,
        paidBy: { plan: "Claude · Max", owner: "João" },
      },
    }),
    said("design-secret", ADA_ID, 90, "", { meta: { secretRequest: expired } }),
    said("design-wait", ATLAS_ID, 20, "The Claude plan hit its limit", {
      meta: {
        bodyCode: "plan_limit_wait_unknown",
        bodyParams: { plan: "Claude" },
        usageWait: { code: "plan_limit", runId: "run-wait", forUserId: "u-walter" },
      },
    }),
  );
  state.summary = {
    agentId: ADA_ID,
    text: "**While you were away**\n\n- The login fix is reviewed: tokens compare in seconds now.\n- João asked if it can ship today. Nobody answered yet.\n- The new cover has two versions, and the team prefers the blue one.\n\nWaiting for you: approve the deploy, or leave it for Monday.",
  };
}

/** #design has no key a summary can use: the sheet offers its agent instead. Each agent has three skills on. */
export function conversationApi(api: ApiClient) {
  api.skills.forAgent = async () => [
    skill("meeting-notes", "Meeting notes", "Turn what was said into decisions and next steps"),
    skill("release-post", "Release post", "Write the post that tells people what changed"),
    skill("weekly-report", "Weekly report", "Put the week's numbers and links on one page"),
  ];
  const sumUp = api.chat.summary.bind(api.chat);
  api.chat.summary = (orgId, channelId, threadId) =>
    channelId === DESIGN_ID
      ? Promise.reject(new ApiError(409, "summary.no_model", "No key a summary can use", { agentId: ADA_ID }))
      : sumUp(orgId, channelId, threadId);
}
