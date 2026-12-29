import { describe, expect, test } from "bun:test";
import { type ApiClient, ApiError, type DriveFolder } from "@agenteschat/client";
import { files } from "../native";
import { asked, controls, meWithRole, ORG_ID, phone, press, seedState, show, tell, until, words } from "../render";

const { DriveScreen } = await import("../../src/features/drive/DriveScreen");
const { zipCopy } = await import("../../src/features/files/source");
const { ImportScreen } = await import("../../src/features/settings/ImportScreen");

const REPORTS: DriveFolder = {
  id: "reports",
  name: "Reports",
  parentId: null,
  createdBy: { type: "person", id: "u-joao" },
  createdAt: "2026-01-05T12:00:00.000Z",
  updatedAt: "2026-01-05T12:00:00.000Z",
};
const ZIP = `/api/app/organizations/${ORG_ID}/drive-zip?folders=reports`;

/** The Drive's top, or the folder itself, on a server that makes its zip or `refuses` to. */
async function drive(
  folderId?: string,
  {
    state = seedState(),
    refuses,
    waits,
  }: { state?: ReturnType<typeof seedState>; refuses?: ApiError; waits?: Promise<void> } = {},
) {
  const picked: unknown[] = [];
  await show(<DriveScreen folderId={folderId} />, {
    state,
    seed: false,
    server: (api: ApiClient) => {
      api.artifacts.folders = async () => [REPORTS];
      api.artifacts.zip = async (_org, what) => {
        picked.push(what);
        await waits;
        if (refuses) throw refuses;
        return { url: ZIP, name: "Reports.zip", files: 2, bytes: 10 };
      };
    },
  });
  return picked;
}
/** What went out of the app, and the address it came from. */
const out = () => phone.shared.map((uri) => [uri.split("/").at(-1), files.get(uri)]);

/** Who sees the Drive and adds nothing to it. */
function onlyReads() {
  const state = seedState();
  meWithRole(state, []);
  for (const role of state.roles ?? []) role.permissions = role.permissions.filter((p) => p !== "upload_files");
  return state;
}

describe("a folder as one zip", () => {
  test("held, by whoever only reads the Drive too", async () => {
    const picked = await drive(undefined, { state: onlyReads() });
    await press(/^Reports/, { hold: 600 });
    expect(controls().join()).not.toContain("Rename");
    await press("Download");
    await until(() => expect(out()).toEqual([["Reports.zip", ZIP]]));
    expect(picked).toEqual([{ folders: ["reports"] }]);
  });

  test("a server that makes none offers none", async () => {
    await drive(undefined, { state: { ...seedState(), authConfig: { askedMeansApproved: undefined } } });
    await press(/^Reports/, { hold: 600 });
    expect(controls().join()).toContain("Rename");
    expect(controls().join()).not.toContain("Download");
  });

  test("while one is on its way it isn't asked for again", async () => {
    let answer = () => {};
    const picked = await drive("reports", { waits: new Promise<void>((resolve) => (answer = resolve)) });
    await press("More actions for Reports");
    await press("Download");
    await press("More actions for Reports");
    expect(controls()).toContain("Download (off)");
    await tell(() => answer());
    await until(() => expect(out()).toHaveLength(1));
    expect(picked).toHaveLength(1);
  });

  test("from its own page, and what the server refuses is said", async () => {
    await drive("reports", { refuses: new ApiError(400, "drive.zip_too_big", "Too much for one download") });
    await press("More actions for Reports");
    await press("Download");
    await until(() => expect(words()).toMatch(/too (big|large|much)/i));
    expect(out()).toEqual([]);
  });
});

test("a server's file is saved as what its name says it is", async () => {
  const kind = async (name: string) => (await zipCopy({ url: ZIP, name })).source.mime;
  expect(await kind("Reports.zip")).toBe("application/zip");
  expect(await kind("agentes-chat-2026-12-25.json")).toBe("application/json");
});

describe("the workspace as a file", () => {
  test("is the zip with its wiki and files", async () => {
    const { state } = await show(<ImportScreen />, { state: seedState() });
    await press("Download the file");
    await until(() =>
      expect(out()).toEqual([["agentes-chat-2026-12-25.zip", `/api/app/organizations/${ORG_ID}/export/zip`]]),
    );
    expect(asked(state, "imports.exportZip")).toHaveLength(1);
  });

  test("from a server that doesn't make one yet, it is the agents' own file", async () => {
    const state = seedState();
    state.exportError = new ApiError(404, "not_found", "Not found");
    await show(<ImportScreen />, { state });
    await press("Download the file");
    await until(() =>
      expect(out()).toEqual([[expect.stringMatching(/\.json$/), `/api/app/organizations/${ORG_ID}/export`]]),
    );
  });

  test("refused, it says why", async () => {
    const state = seedState();
    state.exportError = new ApiError(429, "rate_limited", "Slow down");
    await show(<ImportScreen />, { state });
    await press("Download the file");
    await until(() => expect(words()).toContain("Too many"));
    expect(out()).toEqual([]);
  });
});
