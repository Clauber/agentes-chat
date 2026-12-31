import { expect, test } from "bun:test";
import { ApiError, type AppNotification } from "@agenteschat/client";
import { useConversationWaits } from "@agenteschat/client/lib/conversation-waits";
import { notification } from "../../../web/test/fakes/notifications";
import { ADA_ID, asked, controls, ENG_ID, ORG_ID, press, pressable, seedState, show, until, words } from "../render";

const { WaitingHereBar } = await import("../../src/features/chat/asks");

const NOBODY = new Set<string>();

/** The pill as the conversation's foot holds it, none of its cards among the messages loaded. */
function Pill() {
  const { waitingHere } = useConversationWaits(ORG_ID, {
    channelId: ENG_ID,
    threadId: null,
    dmAgentId: ADA_ID,
    loaded: NOBODY,
    loading: false,
  });
  return <WaitingHereBar items={waitingHere} onOpen={() => {}} />;
}

const waits = (over: Partial<AppNotification> & Pick<AppNotification, "id" | "kind">) =>
  notification({
    waiting: true,
    actors: [{ type: "agent", id: ADA_ID }],
    ...over,
    source: { channelId: ENG_ID, messageId: `m-${over.id}`, ...over.source },
  });

test("a card that waits further up says what it is, as it says itself, and × puts it away, with a way back", async () => {
  const state = seedState({
    notifications: [
      waits({
        id: "role",
        kind: "change_request",
        source: { action: "create_role" },
        latest: { text: "A role for the new team" },
      }),
    ],
  });
  await show(<Pill />, { state });
  await until(() => expect(words()).toContain("Change proposal"));
  // Whose it is, the face says, and the card what it is about; a screen reader hears both.
  expect(pressable(/^Ada proposes a change · A role for the new team/)).not.toBeNull();
  await press("Dismiss");
  expect(asked(state, "notifications.done")).toEqual([[ORG_ID, "role", true]]);
  expect(words()).not.toContain("Change proposal");
  await press("Undo");
  await until(() => expect(words()).toContain("Change proposal"));
});

test("a refused × says why and leaves the card waiting", async () => {
  const state = seedState({
    notifications: [
      waits({ id: "skill", kind: "change_request", source: { action: "install_skill", label: "Brand" } }),
    ],
  });
  await show(<Pill />, {
    state,
    server: (api) => {
      api.notifications.done = async () => {
        throw new ApiError(500, "server.error", "The server is away.");
      };
    },
  });
  await until(() => expect(words()).toContain("Install a skill"));
  await press("Dismiss");
  await until(() => expect(words()).toContain("Install a skill"));
});

test("put away, a card brings the next one, which the pill counts till then", async () => {
  const state = seedState({
    notifications: [
      waits({ id: "team", kind: "change_request", source: { action: "team_proposal" }, latest: { text: "Sales" } }),
      waits({ id: "app", kind: "change_request", source: { action: "connect_app", label: "Gmail" } }),
    ],
  });
  await show(<Pill />, { state });
  await until(() => expect(words()).toContain("+1"));
  const [first, second] = words().includes("Gmail") ? ["Connect Gmail", "New team"] : ["New team", "Connect Gmail"];
  await press("Dismiss");
  expect(words()).not.toContain("+1");
  expect(words()).not.toContain(first);
  expect(words()).toContain(second);
});

test("an agent stopped on an answer keeps its pill", async () => {
  const state = seedState({
    notifications: [waits({ id: "q", kind: "agent_question", latest: { text: "Which environment?" } })],
  });
  await show(<Pill />, { state });
  await until(() => expect(words()).toContain("Which environment?"));
  expect(controls()).not.toContain("Dismiss");
});
