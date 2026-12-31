import { expect, test } from "bun:test";
import type { ApiClient, ArtifactDetail, FileConversationRef } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { message, pass, sockets } from "../chat";
import { busy, given } from "../native";
import {
  ADA_ID,
  asked,
  controls,
  field,
  meWithRole,
  ORG_ID,
  phone,
  press,
  pressable,
  seedState,
  settle,
  show,
  type,
  words,
} from "../render";

const { useArtifact } = await import("@agenteschat/client");
const { useFileDock } = await import("../../src/features/live-files/talk/FileDock");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");
const { RealtimeProvider } = await import("../../src/providers/realtime");
const { Dock } = await import("../../src/ui/Dock");

let made = 0;
/** A document Ada made, on its own screen, its glass at the foot. Each has an address of its own. */
async function open({
  state = seedState(),
  talk = null,
  edits = true,
  about,
  server,
}: {
  state?: ReturnType<typeof seedState>;
  talk?: Partial<ArtifactDetail["conversation"]> | null;
  edits?: boolean;
  about?: Parameters<ReturnType<typeof useFileDock>["write"]>[0];
  server?: (api: ApiClient) => void;
} = {}) {
  const id = `menu-${++made}`;
  const at: FileConversationRef = { channelId: `talk-${id}`, rootId: `root-${id}` };
  let conversation = talk
    ? { ...at, count: 0, lastAt: null, participants: [], working: false, ...talk }
    : (null as ArtifactDetail["conversation"] | null);
  function Page() {
    const file = useArtifact(ORG_ID, id).data;
    const glass = useFileDock(file, { edits });
    return (
      <>
        {about ? <button type="button" aria-label="Ask about it" onClick={() => glass.write(about)} /> : null}
        <Dock shape={glass.shape ?? glass.rest()} />
      </>
    );
  }
  sockets.length = 0;
  const drawn = await show(
    <RealtimeProvider>
      <SheetHostProvider>
        <Page />
      </SheetHostProvider>
    </RealtimeProvider>,
    {
      state,
      server: (api) => {
        api.artifacts.get = async () =>
          ({
            id,
            kind: "document",
            title: "December menu",
            version: 1,
            createdBy: { type: "agent", id: ADA_ID },
            content: { kind: "document" },
            conversation,
          }) as never;
        api.artifacts.conversation = async () => {
          // Read right after: before the words that made it are in.
          conversation = { ...at, count: 0, lastAt: null, participants: [], working: false };
          return at;
        };
        server?.(api);
      },
    },
  );
  await settle(8);
  return { ...drawn, id, at };
}
const ASK = "Ask Ada for a change";
/** Leaves the field, as a touch on the page or the keyboard put away does. */
const leaves = async () => {
  await act(async () => field(/./).blur());
  await pass();
};

test("a change is asked for from the file: the words call its agent, say they went, and lead to the conversation", async () => {
  const { state, at } = await open();
  await press(ASK);
  expect(pressable("Send")).toBeNull();
  await type(ASK, "  the Sunday dish is out ");
  await press("Send");
  await pass();
  expect(asked(state, "chat.post").map(([, channel, input]) => [channel, input])).toEqual([
    [at.channelId, expect.objectContaining({ body: "@ada the Sunday dish is out", threadId: at.rootId })],
  ]);
  expect(words()).toContain("Sent to Ada");
  await press("Open");
  await settle();
  expect(phone.opened).toEqual([`/chat/${at.channelId}?thread=${at.rootId}`]);
  // Back to what the glass offers, with nothing left in it.
  expect(controls()).toContain(ASK);
});

test("with no room for all of it, the glass leaves out the agent's name, which its face says", async () => {
  await open();
  const laidOut = (says: string) =>
    [...document.querySelectorAll("*")].find((el) => el.textContent === says && given.get(el)?.onLayout) as Element;
  const row = laidOut(`${ASK}${ASK}`);
  const layout = (el: Element, width: number) =>
    act(async () => given.get(el)?.onLayout({ nativeEvent: { layout: { width, height: 24 } } }));
  await layout(row, 158);
  await layout(laidOut(ASK), 157.6);
  expect(row.firstChild?.textContent).toBe(ASK);
  await layout(row, 130);
  expect(row.firstChild?.textContent).toBe("Ask for a change");
  // A screen reader says whom.
  expect(controls()).toContain(ASK);
});

test("the keyboard comes up for the words once the glass they are in is drawn", async () => {
  await open();
  await press(ASK);
  await pass(100);
  expect(document.activeElement).toBe(field(ASK));
  expect(phone.ahead).toBe(0);
});

test("the words go once the glass is on its way down with the keyboard, and once however one presses", async () => {
  const { state } = await open({ talk: {} });
  await press(ASK);
  await type(ASK, "shorter");
  await pass(100);
  const hears = busy();
  await press("Send");
  await pass();
  // What changed on the page now would leave the glass behind.
  expect(document.activeElement).toBe(document.body);
  expect(field(ASK).value).toBe("shorter");
  await press("Send");
  await act(async () => hears());
  await pass();
  expect(words()).toContain("Sent to Ada");
  expect(asked(state, "chat.post")).toHaveLength(1);
});

test("the first words said of a file bring the way to its conversation", async () => {
  const { at } = await open();
  await press(ASK);
  await type(ASK, "the Sunday dish is out");
  await press("Send");
  await pass(4000);
  await press("Conversation, 1 message");
  await settle();
  expect(phone.opened).toEqual([`/chat/${at.channelId}?thread=${at.rootId}`]);
});

test("what is written about a part of the file carries it, and someone else named is not the agent", async () => {
  const about = { label: "C3", text: "7.180" };
  const { state } = await open({ talk: {}, about });
  await press("Ask about it");
  expect(words()).toContain("About the selected text");
  await type(ASK, "@rita is this right?");
  await press("Send");
  await pass();
  const [[, , sent] = []] = asked(state, "chat.post");
  expect(sent).toMatchObject({ body: "@rita is this right?", liveRef: { selection: about } });
  expect(words()).toContain("Sent");
  expect(words()).not.toContain("Sent to");
});

test("words left in the glass stay in it, as typed, until they go", async () => {
  await open();
  await press(ASK);
  await type(ASK, "cut the\nsecond line");
  await leaves();
  expect(controls()).toContain("Draft: cut the second line");
  await press("Draft: cut the second line");
  expect(field(ASK).value).toBe("cut the\nsecond line");
});

test("a pasted key waits for an answer, and never goes by itself", async () => {
  const { state } = await open({ talk: {} });
  const key = `sk-ant-api03-${"a1B2".repeat(20)}`;
  await press(ASK);
  await type(ASK, `use ${key} here`);
  await press("Send");
  await pass();
  expect(asked(state, "chat.post")).toEqual([]);
  await press("Remove it");
  await pass();
  expect(field(ASK).value).toBe("use here");
});

test("words that can't be sent say so: refused, waiting for the connection, or back in the glass", async () => {
  const { ApiError } = await import("@agenteschat/client");
  const state = seedState();
  state.failPosts = new ApiError(403, "forbidden", "No");
  await open({ state, talk: {} });
  await press(ASK);
  await type(ASK, "shorter");
  await press("Send");
  await pass();
  expect(words()).toContain("Not sent");

  await open({
    server: (api) => {
      api.artifacts.conversation = async () => {
        throw new ApiError(403, "forbidden", "No");
      };
    },
  });
  await press(ASK);
  await type(ASK, "shorter");
  await press("Send");
  await pass();
  expect(controls()).toContain("Draft: shorter");
});

test("something said there and not read opens the conversation, and so does the glass for who may not write", async () => {
  const state = seedState();
  const talk = { count: 2 };
  const said = await open({
    state,
    talk,
    server: (api) => {
      const id = `menu-${made}`;
      state.messages.push(
        message({
          channelId: `talk-${id}`,
          threadId: `root-${id}`,
          author: { type: "agent", id: ADA_ID },
          body: "**Done**, the Sunday dish changed.",
        }),
      );
      Object.assign(api, {
        reads: { ...api.reads, unreadFiles: async () => [{ artifactId: id, unread: 1, mentions: 0 }] },
      });
    },
  });
  await press("Ada: Done, the Sunday dish changed.");
  await settle();
  expect(phone.opened).toEqual([`/chat/${said.at.channelId}?thread=${said.at.rootId}`]);
  expect(controls()).toContain("Conversation, 2 messages");

  const reader = seedState();
  meWithRole(reader, []);
  for (const role of reader.roles ?? []) role.permissions = role.permissions.filter((key) => key !== "post");
  for (const door of ["Talk about this document", "Ask about it"]) {
    const only = await open({ state: reader, about: { label: "C3", text: "7.180" } });
    await press(door);
    await settle();
    expect(phone.opened).toEqual([`/chat/${only.at.channelId}?thread=${only.at.rootId}`]);
  }
});
