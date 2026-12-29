import { describe, expect, test } from "bun:test";
import { type ApiClient, ApiError, type ChannelEvent, type Message } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { seedDm } from "../../../web/test/fake-api";
import {
  attach,
  connect,
  holdMessage,
  leaveChat,
  live,
  lockTake,
  message,
  more,
  moveTo,
  openChat,
  pass,
  record,
  withVoice,
} from "../chat";
import { chatList } from "../native";
import {
  ADA_ID,
  asked,
  controls,
  ENG_ID,
  field,
  meWithRole,
  on,
  press,
  pressable,
  seedState,
  type,
  words,
} from "../render";

const { HoldMenu } = await import("../../src/features/chat/hold/HoldMenu");

const ME = { type: "person" as const, id: "u-walter" };
const mine = (over: Partial<Message> = {}) => message({ author: ME, ...over });
const KEY = ["sk", "ant", "api03", "thisIsAMadeUpKeyForTestsOnly0000"].join("-");
const EDITING = "Editing message";

async function open(messages: Message[], options: Parameters<typeof openChat>[0] = {}) {
  const state = options.state ?? seedState();
  if (state.me) state.me.user.aiSharing ??= true;
  state.messages = messages;
  await openChat({ ...options, state, over: <HoldMenu /> });
  return state;
}
async function menuOf(text: string) {
  await holdMessage(text);
  const first = controls();
  if (!pressable("More")) return first;
  await more();
  return [...first, ...controls()];
}
async function edit(text: string) {
  await holdMessage(text);
  await press("Edit message");
  await pass();
}
async function remove(text: string) {
  await holdMessage(text);
  await more();
  await press("Delete message");
  await pass(300);
}
const written = () => field(EDITING).value;
const deleted = (m: Message, tombstone = false): ChannelEvent => ({
  type: "message.deleted",
  channelId: m.channelId,
  threadId: m.threadId,
  messageId: m.id,
  ...(tombstone ? { tombstone: { ...m, body: "", meta: {}, deleted: true as const } } : {}),
});

describe("the menu", () => {
  test("my message has both; a person's or an agent's, neither", async () => {
    const state = seedState();
    meWithRole(state, []);
    await open([mine({ body: "my words" }), message({ body: "their words" }), agents("agent words")], { state });
    expect(await menuOf("my words")).toEqual(expect.arrayContaining(["Edit message", "Delete message"]));
    await openChat({ state, over: <HoldMenu /> });
    for (const text of ["their words", "agent words"]) {
      const names = await menuOf(text);
      expect(names).toContain("Copy message link");
      expect(names).not.toContain("Edit message");
      expect(names).not.toContain("Delete message");
      await openChat({ state, over: <HoldMenu /> });
    }
  });

  test("a workspace being deleted takes no change", async () => {
    const state = seedState();
    const [org] = state.me?.organizations ?? [];
    if (org) org.deletion = { requestedAt: "2026-10-01T00:00:00.000Z", dueAt: "2026-10-31T00:00:00.000Z" } as never;
    await open([mine({ body: "my words" })], { state });
    const names = await menuOf("my words");
    expect(names).not.toContain("Edit message");
    expect(names).not.toContain("Delete message");
  });
});

test("a server from before edits and deletes offers neither", async () => {
  const state = seedState();
  state.messages = [mine({ body: "my words" })];
  await openChat({ state, over: <HoldMenu /> });
  const names = await menuOf("my words");
  expect(names).toContain("Copy message link");
  expect(names).not.toContain("Edit message");
  expect(names).not.toContain("Delete message");
});

const agents = (body: string, over: Partial<Message> = {}) =>
  message({ body, author: { type: "agent", id: ADA_ID }, ...over });

describe("editing", () => {
  test("the words are changed in the field, which gives back what was being written, its files too", async () => {
    const state = await open([mine({ body: "see you at two" })]);
    await attach("notes.txt");
    await type(/^Message/, "half a thought");
    await edit("see you at two");
    expect(written()).toBe("see you at two");
    expect(pressable("Attach and more")).toBeNull();
    expect(pressable("Remove notes.txt")).toBeNull();
    await type(EDITING, "see you at three");
    await press("Save");
    await pass();
    expect(asked(state, "chat.editMessage").map((args) => args[2])).toEqual(["see you at three"]);
    expect(asked(state, "chat.post")).toEqual([]);
    expect(words()).toContain("see you at three");
    expect(on().queryByLabelText(EDITING, { selector: "textarea" })).toBeNull();
    expect(field(/^Message/).value).toBe("half a thought");
    expect(pressable("Remove notes.txt")).not.toBeNull();
  });

  test("unchanged words ask the server nothing, and Cancel throws away what was typed", async () => {
    const state = await open([mine({ body: "see you at two" })]);
    await edit("see you at two");
    await press("Save");
    await pass();
    await edit("see you at two");
    await type(EDITING, "something else");
    await press("Cancel");
    await edit("see you at two");
    expect(written()).toBe("see you at two");
    expect(asked(state, "chat.editMessage")).toEqual([]);
  });

  test("while it saves nothing is typed or sent twice; refused, the words stay with why", async () => {
    let refuse = () => {};
    let asks = 0;
    await open([mine({ body: "see you at two" })], {
      server: (api: ApiClient) => {
        api.chat.editMessage = () => {
          asks++;
          return new Promise((_, no) => {
            refuse = () => no(new ApiError(403, "forbidden", "No"));
          });
        };
      },
    });
    await edit("see you at two");
    await type(EDITING, "see you at three");
    await press("Save");
    await pass();
    expect(pressable("Save")).toBeNull();
    expect(pressable("Cancel")).toBeNull();
    await type(EDITING, "typed too late");
    expect(written()).toBe("see you at three");
    await act(async () => refuse());
    await pass();
    expect([written(), asks]).toEqual(["see you at three", 1]);
    expect(pressable("Save")).not.toBeNull();
    expect(pressable("Cancel")).not.toBeNull();
    expect(on().queryByText("see you at two")).not.toBeNull();
  });

  test("while it saves, a passage it quotes can't be taken out", async () => {
    const quotes = [{ text: "The old plan.", source: null }];
    await open([mine({ body: "> The old plan.\n\nsee you at two", meta: { quotes } })], {
      server: (api: ApiClient) => {
        api.chat.editMessage = () => new Promise(() => {});
      },
    });
    await edit("see you at two");
    expect(pressable(/^Quote 1/)).not.toBeNull();
    await type(EDITING, "see you at three");
    await press("Save");
    expect(pressable(/^Quote 1/)).toBeNull();
  });

  test("a key in the new words asks first, and what is taken out of them is taken out here", async () => {
    const state = await open([mine({ body: "the login" })]);
    await edit("the login");
    await type(EDITING, `the login ${KEY}`);
    await press("Save");
    await pass();
    expect(words()).toContain("This looks like an API key");
    await press("Remove it");
    await pass();
    expect(written()).toStartWith("the login");
    expect(written()).not.toContain(KEY);
    expect(asked(state, "chat.editMessage")).toEqual([]);
  });

  test("answering another message ends it, and what was typed over the first is there the next time", async () => {
    await open([mine({ body: "my words" }), message({ body: "their words" })]);
    await edit("my words");
    await type(EDITING, "my other words");
    await holdMessage("their words");
    await press("Reply");
    await pass();
    expect(on().queryByLabelText(EDITING, { selector: "textarea" })).toBeNull();
    expect(words()).toContain("João");
    await edit("my words");
    expect(written()).toBe("my other words");
  });

  test("never offered over a recording under way, which it would cover", async () => {
    const state = seedState();
    if (state.me) state.me.user.aiSharing = true;
    state.messages = [mine({ body: "my words" })];
    await withVoice({ state, over: <HoldMenu /> });
    await record();
    await lockTake();
    const names = await menuOf("my words");
    expect(names).toContain("Delete message");
    expect(names).not.toContain("Edit message");
  });

  test("refused once the conversation was left, the person hears it", async () => {
    let refuse = () => {};
    await open([mine({ body: "see you at two" })], {
      server: (api: ApiClient) => {
        api.chat.editMessage = () =>
          new Promise((_, no) => {
            refuse = () => no(new ApiError(409, "thread.archived", "No"));
          });
      },
    });
    await edit("see you at two");
    await type(EDITING, "see you at three");
    await press("Save");
    await leaveChat();
    expect(words()).not.toContain("archived");
    await act(async () => refuse());
    await pass(300);
    expect(words()).toContain("archived");
  });

  test("whom the draft under it names isn't said over it", async () => {
    const state = seedState();
    const ada = state.agents.find((a) => a.id === ADA_ID);
    if (ada) Object.assign(ada, { ownerUserId: "u-joao", audience: { mode: "people", userIds: ["u-joao"] } });
    await open([mine({ body: "my words" })], { state });
    await type(/^Message/, `@${ada?.handle} look at this`);
    const hint = /doesn't answer you yet/;
    expect(on().queryByText(hint)).not.toBeNull();
    await edit("my words");
    expect(on().queryByText(hint)).toBeNull();
    await press("Cancel");
    expect(on().queryByText(hint)).not.toBeNull();
  });

  test("deleted elsewhere, it ends", async () => {
    const m = mine({ body: "my words" });
    await open([m]);
    await edit("my words");
    await live(ENG_ID, deleted(m));
    expect(on().queryByLabelText(EDITING, { selector: "textarea" })).toBeNull();
  });
});

describe("an edited message", () => {
  test("says so, and opens what it said before, the newest first", async () => {
    const m = mine({ body: "see you at three", editedAt: "2026-10-14T18:00:00.000Z" });
    const state = seedState();
    state.messageVersions = { [m.id]: [{ body: "see you at two", at: m.createdAt }] };
    await open([m, agents("agent report", { editedAt: "2026-10-14T18:00:00.000Z" })], { state });
    await press("Edited. Edit history");
    await pass();
    const sheet = words();
    expect(sheet).toContain("Edit history");
    expect(sheet.indexOf("see you at twothree")).toBeGreaterThan(-1);
    expect(sheet.indexOf("Original")).toBeGreaterThan(sheet.indexOf("see you at twothree"));
    expect(on().getByLabelText("see you at Removed: two Added: three", { exact: false })).toBeTruthy();
  });
});

test("the history open on a message shows none of its words once it is deleted", async () => {
  const m = mine({ body: "see you at three", editedAt: "2026-10-14T18:00:00.000Z" });
  let there = true;
  await open([m], {
    server: (api: ApiClient) => {
      api.chat.messageVersions = async () => {
        if (!there) throw new ApiError(404, "not_found", "Message not found");
        return [
          { body: "see you at three", at: "2026-10-14T18:00:00.000Z" },
          { body: "see you at two", at: m.createdAt },
        ];
      };
    },
  });
  await press("Edited. Edit history");
  await pass();
  expect(words()).toContain("Original");
  there = false;
  await live(ENG_ID, deleted(m));
  await pass(300);
  expect(words()).toContain("Edit history");
  expect(words()).not.toContain("see you at");
});

describe("deleting", () => {
  test("it leaves at once; the toast has the way back once the server answered", async () => {
    let answer = () => {};
    const m = mine({ body: "my words" });
    const state = await open([message({ body: "their words" }), m], {
      server: (api: ApiClient) => {
        const run = api.chat.deleteMessage;
        api.chat.deleteMessage = async (...args) => {
          await new Promise<void>((done) => {
            answer = done;
          });
          return run(...args);
        };
      },
    });
    await remove("my words");
    expect(words()).not.toContain("my words");
    expect(pressable("Undo")).toBeNull();
    await act(async () => answer());
    await pass(300);
    expect(words()).toContain("Message deleted");
    await press("Undo");
    await pass();
    expect(asked(state, "chat.restoreMessage").map((args) => args[1])).toEqual([m.id]);
    expect(words()).toContain("my words");
  });

  test("alone in its thread, open on it, an Undo brings it back there", async () => {
    const m = mine({ body: "my words\n\nand a second line" });
    await open([m], { threadId: m.id });
    await remove("and a second line");
    expect(on().queryByText("and a second line")).toBeNull();
    await press("Undo");
    await pass();
    expect(on().queryByText("and a second line")).not.toBeNull();
  });

  test("an Undo refused once the conversation was left says so", async () => {
    await open([mine({ body: "my words" })], {
      server: (api: ApiClient) => {
        api.chat.restoreMessage = async () => {
          throw new ApiError(404, "message.erased", "No");
        };
      },
    });
    await remove("my words");
    await leaveChat();
    await press("Undo");
    await pass(600);
    expect(words()).toContain("This can't be undone anymore");
  });

  test("refused, it is back with why, and a reply to it later doesn't show it deleted", async () => {
    const m = agents("Which one do we ship?");
    await open([m], {
      server: (api: ApiClient) => {
        api.chat.deleteMessage = async () => {
          throw new ApiError(409, "message.waiting", "No");
        };
      },
    });
    await remove("Which one do we ship?");
    expect(on().queryByText("Which one do we ship?")).not.toBeNull();
    expect(words()).toContain("Something on this message is still open");
    await live(ENG_ID, {
      type: "message.created",
      channelId: ENG_ID,
      messageId: "m-late",
      threadId: m.id,
      message: message({ id: "m-late", threadId: m.id }),
    } as ChannelEvent);
    expect(on().queryByText("Which one do we ship?")).not.toBeNull();
  });

  test("with replies its place stays, with nothing to do on it", async () => {
    const m = mine({ body: "my words" });
    await open([m, message({ body: "a reply", threadId: m.id })]);
    await live(ENG_ID, deleted(m, true));
    expect(words()).not.toContain("my words");
    const place = on().getByText("Message deleted");
    expect(place).toBeTruthy();
    await expect(holdMessage("Message deleted")).rejects.toThrow();
  });

  test("the message being answered goes from the field's card too", async () => {
    const m = message({ body: "their words" });
    await open([m]);
    await holdMessage("their words");
    await press("Reply");
    await pass();
    await live(ENG_ID, deleted(m));
    expect(words()).not.toContain("their words");
    expect(words()).toContain("Original message deleted");
  });

  test("an administrator deletes in a channel what anyone wrote, never in a DM, and edits none of it", async () => {
    const state = await open([message({ body: "their words" }), agents("agent words")]);
    for (const text of ["their words", "agent words"]) {
      const names = await menuOf(text);
      expect(names).toContain("Delete message");
      expect(names).not.toContain("Edit message");
      await openChat({ state, over: <HoldMenu /> });
    }
    const channelId = seedDm(state, { type: "agent", id: ADA_ID }, { body: "just for you" });
    await openChat({ state, channelId, over: <HoldMenu /> });
    expect(await menuOf("just for you")).not.toContain("Delete message");
  });

  test("an administrator who isn't in the channel deletes there too, and edits nothing", async () => {
    const state = seedState();
    for (const c of state.channels) if (c.id === ENG_ID) c.isMember = false;
    await open([mine({ body: "my words" })], { state });
    const names = await menuOf("my words");
    expect(names).toContain("Delete message");
    expect(names).not.toContain("Edit message");
  });
});

test("a delete heard on a full page leaves the older messages to read", async () => {
  const all = Array.from({ length: 130 }, (_, i) => message({ body: `line ${i} of the talk` }));
  await open(all);
  await live(ENG_ID, deleted(all[110] as Message));
  await act(async () => chatList.props.onStartReached());
  await pass();
  expect(words()).toContain("line 5 of");
  expect(words()).not.toContain("line 110 of");
  await live(ENG_ID, deleted(all[7] as Message));
  expect(words()).not.toContain("line 7 of");
  await live(ENG_ID, {
    type: "message.created",
    channelId: ENG_ID,
    messageId: all[7]?.id,
    changedMessage: { ...all[7], body: "line seven again" },
  } as ChannelEvent);
  expect(words()).toContain("line seven again");
});

test("back from a time with no connection, the older pages say what changed meanwhile", async () => {
  const all = Array.from({ length: 330 }, (_, i) => message({ body: `line ${i} of the talk` }));
  const state = await open(all);
  for (let i = 0; i < 3; i++) {
    await act(async () => chatList.props.onStartReached());
    await pass();
  }
  expect(words()).toContain("line 7 of");
  await moveTo({ app: "background" });
  // One of an older page, and one of the latest page that the messages come since push out of it.
  const [edited, ...gone] = [all[5], all[207], all[232]] as [Message, ...Message[]];
  state.messages = [...all, ...Array.from({ length: 6 }, (_, i) => message({ body: `line ${330 + i} of the talk` }))]
    .filter((m) => !gone.includes(m))
    .map((m) => (m === edited ? { ...m, body: "line five, corrected", editedAt: "2026-10-15T09:00:00.000Z" } : m));
  await moveTo({ app: "active" });
  await connect(ENG_ID);
  await pass(300);
  expect(words()).toContain("line five, corrected");
  for (const i of [207, 232]) expect(words()).not.toContain(`line ${i} of`);
  for (const i of [0, 99, 100, 199, 200, 229, 230, 231, 233, 329, 335]) expect(words()).toContain(`line ${i} of`);
});

test("a delete refused in an older page puts the message back where it was", async () => {
  await open(
    Array.from({ length: 130 }, (_, i) => message({ body: `line ${i} of the talk` })),
    {
      server: (api: ApiClient) => {
        api.chat.deleteMessage = async () => {
          throw new ApiError(409, "message.waiting", "No");
        };
      },
    },
  );
  await act(async () => chatList.props.onStartReached());
  await pass();
  await remove("line 5 of the talk");
  const said = words();
  expect(said.indexOf("line 5 of")).toBeGreaterThan(said.indexOf("line 4 of"));
  expect(said.indexOf("line 5 of")).toBeLessThan(said.indexOf("line 6 of"));
});

describe("what a deleted message leaves in what copied it", () => {
  const passed = (over: Record<string, unknown> = {}) => ({
    forwarded: {
      messageId: "m-away",
      author: { type: "agent", id: ADA_ID },
      authorName: "Ada",
      body: "The build is green again.",
      createdAt: "2026-10-14T13:05:00.000Z",
      ...over,
    },
  });
  const gone = passed({ author: { type: "agent", id: null }, authorName: "", body: "", createdAt: "", deleted: true });
  const now = (m: Message, meta: Message["meta"]) =>
    live(ENG_ID, {
      type: "message.created",
      channelId: ENG_ID,
      messageId: m.id,
      changedMessage: { ...m, meta },
    } as ChannelEvent);

  test("a forward keeps its card and what was said over it, with no words, name or time, until Undo", async () => {
    const m = mine({ body: "good news", meta: passed() });
    await open([m]);
    expect(words()).toContain("The build is green again.");
    await now(m, gone);
    expect(words()).toContain("good news");
    expect(words()).toContain("Original message deleted");
    expect(words()).not.toContain("The build is green again.");
    expect(words()).not.toContain("Forwarded from");
    await now(m, passed());
    expect(words()).toContain("The build is green again.");
    expect(words()).not.toContain("Original message deleted");
  });

  test("a forward with nothing left offers neither agent words nor another forward", async () => {
    await open([mine({ body: "", meta: gone })]);
    const names = await menuOf("Original message deleted");
    expect(names).toContain("Delete message");
    for (const name of ["Edit message", "Forward", "Copy", "Select text"]) expect(names).not.toContain(name);
  });
});
