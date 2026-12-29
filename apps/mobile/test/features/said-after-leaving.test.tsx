import { expect, test } from "bun:test";
import { type ApiClient, ApiError } from "@agenteschat/client";
import { type ReactNode, useState } from "react";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { GENERAL_ID, meWithRole, seedDm } from "../../../web/test/fake-api";
import { connect, pass, pickAtlas, say } from "../chat";
import { ADA_ID, ATLAS_ID, ENG_ID, type FakeState, press, seedState, settle, show, words } from "../render";
import { mission, notification } from "./fixtures";

const { ChatScreen } = await import("../../src/features/chat/ChatScreen");
const { AdminAskAdd, AskAdminRow } = await import("../../src/features/shared/AdminAsk");
const { RealtimeProvider } = await import("../../src/providers/realtime");

let leave = () => {};
function Leaves({ children }: { children: ReactNode }) {
  const [here, setHere] = useState(true);
  leave = () => setHere(false);
  return here ? children : null;
}

const chat = (channelId: string, threadId: string | null = null) => (
  <RealtimeProvider>
    <ChatScreen channelId={channelId} threadId={threadId} />
  </RealtimeProvider>
);
const asker = notification({
  id: "n1",
  source: { channelId: GENERAL_ID, agentId: ATLAS_ID },
  latest: { text: "", reason: "channel_agent" },
});

interface Case {
  what: string;
  screen: (state: FakeState) => ReactNode;
  /** The conversation it is in, whose socket is to be connected. */
  channelId?: (state: FakeState) => string;
  ask: () => Promise<unknown>;
  /** The call held until the screen is gone. */
  call: (api: ApiClient, answer: () => Promise<never>) => unknown;
}

const add: Case["call"] = (api, answer) => (api.chat.addMember = answer);
const askAdmins: Case["call"] = (api, answer) => (api.notifications.askAdmins = answer);
let dm = "";

const CASES: Case[] = [
  {
    what: "Add to channel, over the field",
    screen: () => chat(GENERAL_ID),
    channelId: () => GENERAL_ID,
    ask: async () => {
      await pickAtlas();
      await press("Add to channel");
    },
    call: add,
  },
  {
    what: "Add, in the list of the names",
    screen: () => chat(GENERAL_ID),
    channelId: () => GENERAL_ID,
    ask: () => pickAtlas("Add Atlas to the channel"),
    call: add,
  },
  {
    what: "Ask an admin, over the field",
    screen: (state) => {
      meWithRole(state, ["post", "talk_to_agents"]);
      return chat(GENERAL_ID);
    },
    channelId: () => GENERAL_ID,
    ask: async () => {
      await pickAtlas();
      await press("Ask an admin");
    },
    call: askAdmins,
  },
  {
    what: "Ask an admin, in a list",
    screen: () => <AskAdminRow ask={{ what: "webhook", provider: "github" }} />,
    ask: () => press("Ask an admin"),
    call: askAdmins,
  },
  {
    what: "Add to channel, in the inbox",
    screen: () => <AdminAskAdd n={asker} />,
    ask: () => press("Add to channel"),
    call: add,
  },
  {
    what: "/mission",
    screen: (state) => {
      dm = seedDm(state, { type: "agent", id: ADA_ID });
      return chat(dm);
    },
    channelId: () => dm,
    ask: () => say("/mission Tidy the shelves"),
    call: (api, answer) => (api.missions.create = answer),
  },
  {
    what: "/pause",
    screen: () => chat(ENG_ID, "m-1"),
    channelId: () => ENG_ID,
    ask: () => say("/pause"),
    call: (api, answer) => {
      api.missions.ofThread = async () => mission({ id: "ms1", agentId: ADA_ID, channelId: ENG_ID, threadId: "m-1" });
      api.missions.control = answer;
    },
  },
];

async function askAndLeave({ screen, channelId, ask, call }: Case, state = seedState()) {
  const answer = Promise.withResolvers<never>();
  let asked = false;
  await show(<Leaves>{screen(state)}</Leaves>, {
    state,
    server: (api) =>
      call(api, () => {
        asked = true;
        return answer.promise;
      }),
  });
  if (channelId) {
    await pass();
    await connect(channelId(state));
  }
  await ask();
  expect(asked).toBe(true);
  await act(async () => leave());
  return answer;
}

for (const one of CASES)
  test(`${one.what}: refused after the person left, it says why`, async () => {
    const answer = await askAndLeave(one);
    answer.reject(new ApiError(403, "forbidden", "No"));
    await settle();
    expect(words()).toContain("You don't have permission for this.");
  });

test("Ask an admin, sent after the person left, says so", async () => {
  const answer = await askAndLeave(CASES[3] as Case);
  answer.resolve({ sent: 1 } as never);
  await settle();
  expect(words()).toContain("Sent to whoever can do it.");
});
