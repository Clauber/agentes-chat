import { expect, test } from "bun:test";
import type { ArtifactDetail, LiveKind } from "@agenteschat/client";
import type { PeerState } from "@agenteschat/live";
import { act } from "react";
import { caughtUp, openLive } from "../live";
import { goTo } from "../native";
import { ADA_ID, controls, ORG_ID, on, press, seedState, settle, words } from "../render";

const { useArtifact } = await import("@agenteschat/client");
const { FileChips } = await import("../../src/features/live-files/shared/FileChips");
const { followingIn, setFollowing } = await import("../../src/features/live-files/shared/follow");
const { useLiveDoc } = await import("../../src/features/live-files/shared/useLiveDoc");
const { FloatingChips, PageChips } = await import("../../src/ui");

const ADA = { kind: "agent", id: ADA_ID } as const;
const RITA = { kind: "person", id: "u-rita" } as const;
const JOAO = { kind: "person", id: "u-joao" } as const;

/** What stands under the title of a file João changed at noon, an hour ago. */
const open = (kind: LiveKind = "document", more: Partial<Parameters<typeof openLive>[2]> = {}) => {
  function Under({ id }: { id: string }) {
    const live = useLiveDoc(id, { kind });
    const file = useArtifact(ORG_ID, id).data as ArtifactDetail | undefined;
    const from = { name: "Menu.docx", said: "Imported from Menu.docx by João" };
    const chips = <FileChips live={live} kind={kind} detail={file} from={kind === "document" ? from : undefined} />;
    return kind === "canvas" ? <FloatingChips top={100}>{chips}</FloatingChips> : <PageChips>{chips}</PageChips>;
  }
  return openLive(kind, (id) => <Under id={id} />, more);
};

/** With Rita in the workspace too. */
const withRita = () => {
  const state = seedState();
  const joao = state.members.find((m) => m.userId === JOAO.id);
  if (joao) state.members.push({ ...joao, userId: RITA.id, name: "Rita", email: "rita@example.com" });
  return { state };
};

test("under a file's title: who changes it now and who else has it open", async () => {
  const { here } = await open("document", withRita());
  expect(words()).toContain("João");
  await here(ADA, { mode: "editing" });
  // While someone changes it, who did last is old news.
  expect(words()).not.toContain("João");
  await here(RITA, { mode: "viewing" });
  expect(controls()).toEqual(["Ada is writing, Follow", "Rita is here, Follow"]);
  await here(JOAO, { mode: "editing" });
  expect(controls()).toEqual(["Ada and João are writing", "Rita is here, Follow"]);
  for (const who of [ADA, RITA, JOAO]) await here(who, null);
  expect(controls()).toEqual([]);
  expect(words()).toContain("João");
});

test("their names lead to where they are: to the one named, or of several to the one picked by what they do", async () => {
  const { id, here, server } = await open("document", withRita());
  const followed = () => {
    const state = server.file(id).peers.get(followingIn(id) ?? -1)?.state as PeerState | undefined;
    return state?.user.id;
  };
  await here(ADA, { mode: "editing" });
  await press("Ada is writing, Follow");
  await settle();
  expect(followed()).toBe(ADA_ID);
  setFollowing(id, null);
  await here(JOAO, { mode: "editing", activity: { key: "writingDocument" } });
  await here(RITA, { mode: "viewing" });
  await press("Ada and João are writing");
  await settle();
  expect(controls()).toEqual(expect.arrayContaining(["Ada, Editing", "João, Writing in the document"]));
  await press(/^João/);
  await settle();
  expect(followed()).toBe(JOAO.id);
});

test("what I must know of a file comes first: that I may only read it, or that there is no connection once it lasts", async () => {
  const { server, id } = await open("spreadsheet", { mode: "view" });
  expect(words()).toMatch(/^Read-only.*João/);
  server.setMode(id, "edit");
  await caughtUp();
  expect(words()).not.toContain("Read-only");
  server.offline = true;
  server.closeSockets();
  await caughtUp();
  expect(words()).not.toContain("No connection");
  await caughtUp(1300);
  expect(words()).toMatch(/^No connection/);
});

test("back from its conversation a file takes up its connection again without saying it had none", async () => {
  const { server, id } = await open();
  const look = (focused: boolean) => act(async () => goTo({ focused }));
  await look(false);
  await caughtUp(6000);
  expect(server.file(id).peers.size).toBe(0);
  server.offline = true;
  await look(true);
  expect(words()).not.toContain("No connection");
  await caughtUp(1300);
  expect(words()).toMatch(/^No connection/);
});

test("over a drawing they say only who is in it now", async () => {
  const { here } = await open("canvas");
  expect(words()).toBe("");
  await here(ADA, { mode: "editing" });
  expect(controls()).toEqual(["Ada is drawing, Follow"]);
  await here(ADA, null);
  await caughtUp(200);
  expect(words()).toBe("");
});

test("a file made from an Office one says its name, and how it came whole to who hears it", async () => {
  await open();
  expect(on().getByLabelText("Imported from Menu.docx by João").textContent).toBe("Menu.docx");
});
