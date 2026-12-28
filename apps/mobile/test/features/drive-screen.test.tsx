import { beforeEach, describe, expect, test } from "bun:test";
import type { ApiClient, Artifact, ArtifactFilters, LivePresent } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { now, tell } from "../native";
import { ATLAS_ID, controls, on, phone, press, pressable, seedState, settle, show, until, words } from "../render";

const { useLocalSearchParams } = await import("expo-router");
const { DriveScreen } = await import("../../src/features/drive/DriveScreen");
const { STORED, writeValue } = await import("../../src/lib/storage");

beforeEach(async () => {
  Object.assign(now, { focused: true });
  await writeValue(STORED.driveOrder, null);
  await writeValue(STORED.driveLook, null);
});

const DAY = 24 * 60;
/** A file of mine at the Drive's top, changed `ago` minutes ago. */
function file(title: string, ago: number, over: Partial<Artifact> = {}): Artifact {
  const me = { type: "person", id: seedState().me?.user.id ?? "" } as const;
  const at = new Date(Date.now() - ago * 60_000).toISOString();
  return {
    id: title,
    kind: title.includes(".") ? "file" : "document",
    title,
    version: 1,
    channelId: null,
    threadId: null,
    createdBy: me,
    updatedBy: me,
    createdAt: at,
    updatedAt: at,
    canEdit: true,
    untrusted: false,
    audience: { kind: "workspace" },
    folderId: null,
    ...over,
  };
}

/** A server whose Drive holds these files, `most` to a page, and what its list was asked for (never the strip's). */
function holds(files: Artifact[], { most = 100, before }: { most?: number; before?: () => unknown } = {}) {
  const asked: (ArtifactFilters & { cursor?: string })[] = [];
  const server = (api: ApiClient) => {
    api.artifacts.page = async (_orgId, filters = {}, cursor) => {
      const { limit, kinds, folderId, sort, q = "" } = filters;
      const all = files
        .filter((a) => !kinds || kinds.includes(a.kind))
        .filter((a) => folderId === undefined || a.folderId === folderId)
        .filter((a) => a.title.toLowerCase().includes(q))
        .sort((a, b) => (sort === "name" ? a.title.localeCompare(b.title) : b.updatedAt.localeCompare(a.updatedAt)));
      const counts = Object.fromEntries(
        Object.entries(Object.groupBy(files, (a) => a.kind)).map(([k, v]) => [k, v?.length]),
      );
      if (limit) return { artifacts: all.slice(0, limit), nextCursor: null, counts };
      asked.push({ ...filters, ...(cursor ? { cursor } : {}) });
      await before?.();
      const from = Number(cursor ?? 0);
      const next = from + most < all.length ? String(from + most) : null;
      return { artifacts: all.slice(from, from + most), nextCursor: next };
    };
  };
  return { asked, server };
}

/** The files on screen by name, in order: the strip's, then the list's, which starts after the words over it. */
function shown() {
  const all = controls();
  const words = all.indexOf("Display");
  const names = (part: string[]) =>
    part.flatMap((said) => /^(.+?), (?:Document|Image|File|Spreadsheet|Presentation), /.exec(said)?.[1] ?? []);
  return { strip: names(all.slice(0, words)), list: names(all.slice(words)) };
}
/** Asks for more of the list until nothing offers more. */
async function toTheEnd() {
  for (let i = 0; i < 20 && pressable("Show more"); i++) await press("Show more");
}
/** Chooses this in the menu at the end of the words over the list. */
async function choose(name: string) {
  await press("Display");
  await press(name);
}

describe("the Drive's list", () => {
  const many = (count: number) => Array.from({ length: count }, (_, i) => file(`Report ${i}`, i + 1));

  test("it opens with a screen of files and grows; a page that didn't load is asked for again by its own line", async () => {
    let answers = 0;
    const { asked, server } = holds(many(160), {
      before: async () => {
        if (++answers !== 2) return;
        // On its way for a moment, as from any server: long enough to be drawn as such.
        await new Promise((done) => setTimeout(done, 20));
        throw new Error("the next page didn't load");
      },
    });
    await show(<DriveScreen />, { server });
    const first = shown().list.length;
    expect(first).toBeLessThan(30);
    await press("Show more");
    expect(shown().list).toHaveLength(first * 2);
    await toTheEnd();
    // Every file there is shows, and nothing asks again by itself.
    await until(() => expect(shown().list).toHaveLength(100));
    await act(() => new Promise((done) => setTimeout(done, 60)));
    expect([asked.length, controls().includes("Show more")]).toEqual([2, false]);
    await press(/Try again$/);
    await toTheEnd();
    expect(shown().list).toHaveLength(160);
    expect(asked.map(({ cursor }) => cursor)).toEqual([undefined, "100", "100"]);
  });

  test("the order chosen is the phone's own while it holds every file, and the server's when there are more", async () => {
    const few = holds([file("Beta", 1), file("alfa", 2), file("Gama", 40 * DAY)]);
    await show(<DriveScreen />, { server: few.server });
    expect(shown().list).toEqual(["Beta", "alfa", "Gama"]);
    expect(words()).toContain("Today");
    await choose("Name");
    expect(shown().list).toEqual(["alfa", "Beta", "Gama"]);
    expect(words()).not.toContain("Today");
    expect(few.asked).toHaveLength(1);

    // The first by name is on a page the phone hasn't read.
    let answer = () => {};
    let waits = false;
    const more = holds([...many(20), file("Ata", 90 * DAY)], {
      most: 20,
      before: () => (waits ? new Promise<void>((done) => (answer = done)) : undefined),
    });
    await writeValue(STORED.driveOrder, null);
    await show(<DriveScreen />, { server: more.server });
    waits = true;
    await choose("Name");
    // What it has read, in the order asked for, until the server says the whole of it.
    expect(shown().list[0]).toBe("Report 0");
    await act(async () => answer());
    await settle();
    expect(shown().list.slice(0, 2)).toEqual(["Ata", "Report 0"]);
    expect(more.asked.filter(({ sort }) => sort)).toEqual([{ folderId: null, sort: "name" }]);
  });

  test("how the files are shown is still so the next time, and in the folders too", async () => {
    const inside = { folderId: "f1" };
    const { server } = holds([file("Beta", 1, inside), file("alfa", 2, inside), file("Plan", 3)]);
    await show(<DriveScreen />, { server });
    await choose("Name");
    await choose("Grid");
    await show(<DriveScreen folderId="f1" />, { server });
    expect(controls().filter((said) => said.includes(", Document, "))).toEqual([
      expect.stringMatching(/^alfa/),
      expect.stringMatching(/^Beta/),
    ]);
    await show(<DriveScreen />, { server });
    await press("Display");
    const chosen = on().getAllByRole("menuitemradio", { checked: true });
    expect(chosen.map((el) => el.textContent)).toEqual(["Name", "Grid"]);
  });

  test("a type answers at once with the ones the page already has, then with the whole Drive's", async () => {
    let answer = () => {};
    let waits = false;
    const { asked, server } = holds(
      [file("Plan", 1), file("vitrine.png", 2), file("fitas.jpg", 3, { folderId: "f1" })],
      {
        before: () => (waits ? new Promise<void>((done) => (answer = done)) : undefined),
      },
    );
    await show(<DriveScreen />, { server });
    waits = true;
    await press("Images");
    expect(shown().list).toEqual(["vitrine.png"]);
    await act(async () => answer());
    await settle();
    expect(shown().list).toEqual(["vitrine.png", "fitas.jpg"]);
    expect(asked.at(-1)).toEqual({ kinds: ["file"] });
    await press("Docs");
    expect(shown().list).toEqual(["Plan"]);
    await act(async () => answer());
    waits = false;
    await press("Spreadsheets");
    expect(words()).toContain("Nothing of this type yet");
    await press("All");
    expect(shown().list).toEqual(["Plan", "vitrine.png"]);
  });

  test("a picture opens among the pictures of its list, to swipe through", async () => {
    const { server } = holds([file("a.png", 1), file("Plan", 2), file("b.jpg", 3)]);
    await show(<DriveScreen />, { server });
    await press(/^b\.jpg/);
    expect(phone.opened).toEqual([{ pathname: "/images", params: { files: "a.png@1~i,b.jpg@1~i", at: "1" } }]);
  });
});

describe("the strip of the Drive's last files", () => {
  const FILES = [
    file("Plan", 1),
    file("Sales", 2),
    file("Deck", 3),
    file("Notes", 4, { folderId: "f1" }),
    file("Old", DAY),
  ];
  const writes = (id: string) => (api: ApiClient) => {
    const presence = async () => ({ [id]: [{ kind: "agent", id: ATLAS_ID, mode: "editing" }] as LivePresent[] });
    api.live = { ...api.live, presence } as unknown as typeof api.live;
  };

  test("whatever folder they are in, the one an agent is writing first; none with fewer than the list shows by itself", async () => {
    const { server } = holds(FILES);
    await show(<DriveScreen />, {
      server: (api) => {
        server(api);
        writes("Deck")(api);
      },
    });
    expect(shown().strip).toEqual(["Deck", "Plan", "Sales", "Notes", "Old"]);
    expect(shown().list).toEqual(["Plan", "Sales", "Deck", "Old"]);
    expect(words()).toContain("Atlas is editing");
    await show(<DriveScreen />, { server: holds(FILES.slice(0, 3)).server });
    expect(shown()).toEqual({ strip: [], list: ["Plan", "Sales", "Deck"] });
  });

  test("the file someone came to see leads and is marked, in sight whatever its folder, until they leave the Drive", async () => {
    const { server } = holds(FILES);
    const marked = () =>
      [...document.querySelectorAll("[aria-selected=true]")].map((el) => el.getAttribute("aria-label")?.split(",")[0]);
    const Route = () => <DriveScreen highlightId={useLocalSearchParams<{ artifact?: string }>().artifact ?? null} />;
    await show(<Route />, { server, params: { artifact: "Plan" } });
    expect([shown().strip[0], marked()]).toEqual(["Plan", ["Plan", "All", "Plan"]]);
    // Not among the last ones, and in a folder: read by itself.
    await show(<Route />, {
      params: { artifact: "Contract" },
      server: (api) => {
        server(api);
        const { get } = api.artifacts;
        const old = file("Contract", 300 * DAY, { folderId: "f1" });
        api.artifacts.get = async (org, id, version) =>
          id === "Contract"
            ? { ...old, shownVersion: 1, content: { kind: "document", markdown: "" } }
            : get(org, id, version);
      },
    });
    expect(shown().strip.slice(0, 2)).toEqual(["Contract", "Plan"]);
    await act(async () => {
      Object.assign(now, { focused: false });
      tell("screen");
    });
    await settle();
    expect(phone.params.artifact).toBeUndefined();
    // Back in it, nothing leads but the latest.
    await act(async () => {
      Object.assign(now, { focused: true });
      tell("screen");
    });
    await settle();
    expect([shown().strip[0], marked()]).toEqual(["Plan", ["All"]]);
  });
});
