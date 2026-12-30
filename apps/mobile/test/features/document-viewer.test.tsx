import { afterEach, expect, jest, mock, test } from "bun:test";
import { ApiError, type ArtifactContent } from "@agenteschat/client";
import { PAGE_CSP } from "@agenteschat/client/lib/isolated-page";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { fileOf, openFile, type Server, upload } from "../file";
import { given, screenOptions } from "../native";
import { controls, phone, press, pressable, settle, words } from "../render";

/** The files handed to the system's share sheet, and those saved on the phone. */
const sent: string[] = [];
const kept: string[] = [];
afterEach(() => {
  jest.useRealTimers();
  sent.length = 0;
  kept.length = 0;
});
const source = await import("../../src/features/files/source");
mock.module("../../src/features/files/source", () => ({
  ...source,
  shareFile: async (_api: unknown, _orgId: string, file: { title: string }) => sent.push(file.title),
  localCopy: async (_api: unknown, _orgId: string, file: { title: string }) => ({ uri: file.title, source: {} }),
  downloadFile: async ({ uri }: { uri: string }) => kept.push(uri) > 0,
}));
const { ISOLATED_WEB_VIEW, STORAGE_STANDINS } = await import("../../src/features/blocks/logic");

const REPORT = upload("report.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");

test("what one must know of a file stands under its name, and who sees a private one leads to its sharing", async () => {
  await openFile(fileOf(upload("notes.txt", "text/plain", "Milk")));
  expect(words()).toMatch(/^notes\.txt.*João · .*TXT · 4\sbytes.*Milk/);
  await openFile(
    fileOf(upload("notes.txt", "text/plain", "Milk"), { audience: { kind: "channel", name: "sales", private: true } }),
  );
  await press(/#sales/);
  expect(phone.opened).toEqual([{ pathname: "/file-share", params: { id: "a-file" } }]);
});

test("an older version says which one it is, not who changed the file since", async () => {
  await openFile(fileOf(upload("notes.txt", "text/plain", "Milk"), { version: 5, shownVersion: 3 }));
  expect(words()).toContain("Version 3");
  expect(words()).not.toContain("João");
});

test("its copy goes out by the bar's button, its words and the rest by the menu", async () => {
  await openFile(fileOf(upload("notes.txt", "text/plain", "Milk")));
  await press("Send a copy");
  expect(sent).toEqual(["notes.txt"]);
  await press("More options");
  expect(controls()).toEqual(["Copy text", "Download", "View in Drive", "Share", "Rename", "Move to"]);
  await press("Copy text");
  expect(phone.copied).toEqual(["Milk"]);
});

test("a JSON file reads set out, and as it was written from its menu", async () => {
  await openFile(fileOf(upload("data.json", "application/json", '{"a":[1,2]}')));
  expect(words()).toContain('"a": [\n    1,');
  await press("More options");
  await press("Raw");
  expect(words()).toContain('{"a":[1,2]}');
  await press("More options");
  await press("Copy text");
  expect(phone.copied).toEqual(['{"a":[1,2]}']);
});

test("Markdown reads as a page, one too long for that as it was written", async () => {
  await openFile(fileOf(upload("plan.md", "text/markdown", "# Launch\n\nIt is **today**.")));
  expect(words()).toContain("LaunchIt is today.");
  await openFile(fileOf(upload("plan.md", "text/markdown", `# Launch\n${"word ".repeat(60_000)}`)));
  expect(words()).toContain("# Launch");
});

test("a file with nothing written in it says so", async () => {
  for (const [name, type] of [
    ["notes.txt", "text/plain"],
    ["plan.md", "text/markdown"],
  ] as const) {
    await openFile(fileOf(upload(name, type, "\n")));
    expect(words()).toContain("Empty for now.");
  }
});

test("a change of code reads file by file, a diagram as its source", async () => {
  const files = [
    { path: "src/price.ts", patch: "@@ -1 +1 @@\n-const price = 10;\n+const price = 12;" },
    { path: "README.md", patch: "@@ -1 +1 @@\n-Old\n+New" },
  ];
  await openFile(fileOf({ kind: "diff", files } as ArtifactContent));
  expect(words()).toMatch(/price\.ts.*const price = 12;.*README\.md.*New/s);
  await openFile(fileOf({ kind: "diagram", mermaid: "graph TD; A-->B" } as ArtifactContent));
  expect(words()).toContain("graph TD; A-->B");
});

test("a page runs apart from the app, whoever wrote it: its policy comes before its own words", async () => {
  const page = "<head><title>Report</title></head><p>Sold out</p>";
  const server = (api: Server) => {
    api.live.officePreview = async () => ({ kind: "document", html: page }) as never;
  };
  for (const content of [
    { kind: "html", html: page } as ArtifactContent,
    upload("report.html", "text/html", page),
    REPORT,
  ]) {
    await openFile(fileOf(content), { server });
    const frames = [...document.querySelectorAll("div")].flatMap((el) => {
      const { source, ...how } = given.get(el) ?? {};
      return source ? [{ ...(source as { html: string }), how }] : [];
    });
    expect(frames).toEqual([{ html: expect.stringContaining(page), how: expect.objectContaining(ISOLATED_WEB_VIEW) }]);
    const [{ html } = { html: "" }] = frames;
    const before = html.slice(0, html.indexOf(page));
    expect(before).toContain(PAGE_CSP);
    // One that touches the storage it has none of here keeps drawing.
    expect(before).toContain(STORAGE_STANDINS);
  }
});

test("a page stays under its shapes while it isn't drawn: until it says so, or some seconds after it loaded", async () => {
  /** The page just opened: what its web view hears of it, and whether something still stands over it. */
  const opened = async () => {
    await openFile(fileOf(upload("report.html", "text/html", "<p>Sold out</p>")));
    const frame = [...document.querySelectorAll("div")].find((el) => given.get(el)?.source);
    const hears = (name: string, nativeEvent: object = {}) =>
      act(async () => (frame && given.get(frame)?.[name])?.({ nativeEvent }));
    return { hears, covered: () => frame?.nextElementSibling != null };
  };
  const page = await opened();
  await page.hears("onLoadEnd");
  await page.hears("onMessage", { data: "sold out" });
  expect(page.covered()).toBe(true);
  await page.hears("onMessage", { data: "drawn" });
  expect(page.covered()).toBe(false);

  const silent = await opened();
  jest.useFakeTimers();
  await silent.hears("onLoadEnd");
  expect(silent.covered()).toBe(true);
  await act(async () => void jest.advanceTimersByTime(10_000));
  expect(silent.covered()).toBe(false);
});

test("an Office file is edited as a copy of ours, by whoever may add files here", async () => {
  const word = fileOf(REPORT);
  const server = (api: Server) => {
    api.live.officePreview = async () => ({ kind: "document", html: "<p>Sold out</p>" }) as never;
    api.live.openAs = async () => fileOf({ kind: "document" } as ArtifactContent, { id: "a-copy" }) as never;
  };
  await openFile(word, { server });
  await press("Edit as document");
  await settle();
  expect(phone.opened).toEqual([{ pathname: "/document/[id]", params: { id: "a-copy" } }]);
  await openFile(word, { server, mayAdd: false });
  expect(pressable("Edit as document")).toBeNull();
});

test("a file the phone doesn't draw goes to another app, one too large to read here is saved", async () => {
  await openFile(fileOf(upload("photos.zip", "application/zip", "", 9_000)));
  expect(words()).toContain("Send it to another app to open it.");
  await press("Send a copy");
  expect(sent).toEqual(["photos.zip"]);
  await openFile(fileOf(upload("log.txt", "text/plain", "", 40_000_000)));
  await press("Download");
  expect(kept).toEqual(["log.txt"]);
});

test("what a finger moves sideways leaves the way back to the screen's edge", async () => {
  for (const [name, type] of [
    ["plan.pdf", "application/pdf"],
    ["prices.csv", "text/csv"],
  ] as const) {
    await openFile(fileOf(upload(name, type)));
    expect(screenOptions()).toMatchObject({ fullScreenGestureEnabled: false });
  }
  await openFile(fileOf(upload("notes.txt", "text/plain")));
  expect(screenOptions()).not.toHaveProperty("fullScreenGestureEnabled");
});

test("a link that didn't say what it leads to goes on to where that opens, at the message it names", async () => {
  await openFile(fileOf({ kind: "spreadsheet" } as ArtifactContent), { focusId: "m-1" });
  expect(phone.opened).toEqual([{ pathname: "/spreadsheet/[id]", params: { id: "a-file", m: "m-1" } }]);
  const photo = fileOf(upload("shoes.png", "image/png"));
  await openFile(photo);
  expect(phone.opened).toEqual([expect.objectContaining({ pathname: "/images" })]);
  await openFile(photo, { focusId: "m-2" });
  expect(phone.opened).toEqual([
    { pathname: "/images", params: expect.objectContaining({ m: "m-2", files: expect.stringContaining("a-file") }) },
  ]);
});

test("a file that is gone leads back to the Drive, one that didn't come is tried again", async () => {
  await openFile(() => {
    throw new ApiError(404, "artifact.not_found", "gone");
  });
  expect(controls()).toContain("Back to the Drive");
  expect(controls()).not.toContain("Try again");
  let answers = false;
  await openFile(() => {
    if (!answers) throw new ApiError(500, "internal", "down");
    return fileOf(upload("notes.txt", "text/plain", "Milk"));
  });
  answers = true;
  await press("Try again");
  await settle(12);
  expect(words()).toContain("Milk");
});
