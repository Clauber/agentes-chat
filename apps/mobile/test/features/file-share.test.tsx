import { expect, test } from "bun:test";
import type { ArtifactDetail } from "@agenteschat/client";
import { asked, controls, ORG_ID, phone, press, pressable, show, until, words } from "../render";

const { FileShareSheet } = await import("../../src/features/files/ShareSheet");

const INTERNAL = "Copy internal link";
const PUBLIC = "Copy public link";

/** Compartilhar on a file the person put in the Drive, or on that file as someone else finds it. */
async function share(found: Partial<ArtifactDetail> = {}) {
  const { state } = await show(<FileShareSheet id="notes" />, {
    server: (api) => {
      const { get, upload } = api.artifacts;
      const file = upload(ORG_ID, new File(["Milk"], "notes.txt", { type: "text/plain" }));
      api.artifacts.get = async (orgId) => ({ ...(await get(orgId, (await file).id)), ...found });
    },
  });
  await until(() => expect(controls()).toContain(INTERNAL));
  return state;
}

test("who sees a file is saved on its own page, which then gives the tray back with who sees it now", async () => {
  const state = await share();
  await press("Who sees it");
  expect(controls().at(-1)).toBe("Save");
  await press("Everyone in the workspace");
  await press("No access");
  await press("Back");
  expect(controls()).toEqual(["Cancel", "Discard"]);
  await press("Cancel");
  await press("Save");
  expect(asked(state, "artifacts.setAccess")).toMatchObject([[ORG_ID, expect.any(String), { workspace: "none" }]]);
  await until(() => expect(controls()).toContain("Who sees it, Only you and admins"));
  // Who sees it never makes it public.
  expect(asked(state, "artifacts.publishLink")).toEqual([]);
});

test("one touch of its switch makes the public link, which is the one to copy until the person takes it back", async () => {
  const state = await share();
  await until(() => expect(controls().join()).toContain("Public link"));
  await press("Public link");
  await until(() => expect(controls()).toContain(PUBLIC));
  expect(asked(state, "artifacts.publishLink")).toMatchObject([[ORG_ID, { minutes: 24 * 60 }]]);
  await press("Expires after");
  await press("No expiration");
  await until(() => expect(controls()).toContain("Expires after, No expiration"));
  await press("Public link");
  expect(controls()).toEqual(["Cancel", "Revoke link"]);
  await press("Cancel");
  await press("Public link");
  await press("Revoke link");
  await until(() => expect(controls()).not.toContain(PUBLIC));
  expect(controls().at(-1)).toBe(INTERNAL);
});

test("a file whose public link was ended says why, with nothing to make or take back", async () => {
  await show(<FileShareSheet id="notes" />, {
    server: (api) => {
      const { get, upload, inspectLink } = api.artifacts;
      const file = upload(ORG_ID, new File(["Milk"], "notes.txt", { type: "text/plain" }));
      api.artifacts.get = async (orgId) => get(orgId, (await file).id);
      api.artifacts.inspectLink = async (orgId, target) => ({
        ...(await inspectLink(orgId, target)),
        ended: { reason: "Terms 5: phishing", cloud: true },
      });
    },
  });
  await until(() => expect(words()).toContain("Terms 5: phishing"));
  expect(pressable(/^Public link/)).toBeNull();
  expect(controls()).toContain(INTERNAL);
});

test("the link copied, the tray says so and goes", async () => {
  await share();
  phone.copied = [];
  phone.back = 0;
  await press(INTERNAL);
  expect(phone.copied).toEqual([expect.stringMatching(/^https:.*[?]artifact=/)]);
  expect(words()).toContain("Copied");
  await until(() => expect(phone.back).toBe(1));
});

test("whoever only reads a file sees who else does, and has nothing to change", async () => {
  await share({ canShare: false, myAccess: "view" });
  expect(words()).not.toContain("Public link");
  await press("Who sees it");
  expect(controls()).not.toContain("Save");
});
