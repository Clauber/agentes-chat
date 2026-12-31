import { expect, test } from "bun:test";
import { attach, draft, holdUploads, openChat, pass, say } from "../chat";
import { asked, ENG_ID, type FakeState, press, pressable, seedState, type } from "../render";

const { File } = await import("expo-file-system");
const { boxes, keepFiles, keptFiles } = await import("../../src/features/chat/draft-files");
const { drafts } = await import("../../src/lib/drafts");
const { placeKey, setServer } = await import("../../src/lib/server");

const REMOVE = "Remove notes.txt";
const FIELD = /^(Message|Reply)/;

/** The conversation as the app opens on it again after the phone closed it. */
async function reopen(state: FakeState, options: Parameters<typeof openChat>[0] = {}) {
  boxes.clear();
  await openChat({ state, keepFiles: true, ...options });
}

test("files not sent yet are back with their words after the app was closed, and go with the message", async () => {
  const state = seedState();
  await openChat({ state });
  new File("cache/notes.txt").write("The plan");
  await attach("notes.txt");
  await type(FIELD, "read this");
  let uploads: ReturnType<typeof holdUploads> = [];
  // `openChat` empties the field's words, never its files.
  await reopen(state, { server: (api) => (uploads = holdUploads(api)) });
  expect(pressable(REMOVE)).not.toBeNull();
  await say("read this");
  await uploads[0]?.up();
  await pass();
  expect(uploads.map((u) => u.name)).toEqual(["notes.txt"]);
  expect(asked(state, "chat.post").at(-1)?.slice(1)).toMatchObject([
    ENG_ID,
    { body: "read this", attachments: [expect.any(String)] },
  ]);
  // Sent, they wait for nobody.
  await reopen(state);
  expect(pressable(REMOVE)).toBeNull();
});

test("one taken out doesn't come back, nor one the phone no longer has", async () => {
  const state = seedState();
  await openChat({ state });
  new File("cache/notes.txt").write("The plan");
  await attach("notes.txt");
  await press(REMOVE);
  await reopen(state);
  expect(pressable(REMOVE)).toBeNull();
  await attach("notes.txt");
  new File("cache/notes.txt").delete();
  await reopen(state);
  expect(pressable(REMOVE)).toBeNull();
  expect(draft()).toBe("");
});

test("an iPhone that moved the app's folder still has them", async () => {
  const state = seedState();
  new File("cache/ImagePicker/cover.png").write("...");
  await openChat({ state });
  const was = "file:///var/mobile/Containers/Data/Application/before-the-update/Library/Caches/ImagePicker/cover.png";
  drafts.set(`files:channel:${ENG_ID}`, JSON.stringify([{ id: was, uri: was, name: "cover.png", type: "image/png" }]));
  await reopen(state);
  expect(boxes.any((file) => file.uri === "cache/ImagePicker/cover.png")).toBe(true);
  await press("Remove cover.png");
});

test("an upload that ends after a change of account leaves its files out of the other person's drafts", async () => {
  new File("cache/notes.txt").write("The plan");
  const was = placeKey();
  const file = { id: "1", uri: "cache/notes.txt", name: "notes.txt", type: "text/plain", state: "waiting" as const };
  await setServer("https://other.example.com");
  keepFiles(was, "channel:shared", [file]);
  expect(keptFiles("channel:shared")).toEqual([]);
  await setServer(was);
  keepFiles(was, "channel:shared", [file, file]);
  // One photo picked twice is two files, each taken out alone.
  expect(new Set(keptFiles("channel:shared").map((f) => f.id)).size).toBe(2);
  keepFiles(was, "channel:shared", []);
});
