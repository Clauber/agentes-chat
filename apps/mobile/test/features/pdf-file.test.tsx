import { afterEach, expect, mock, test } from "bun:test";
import type { ArtifactDetail, LiveSelection } from "@agenteschat/client";
import { focusManager } from "@tanstack/react-query";
import { useEffect } from "react";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { message, pass } from "../chat";
import { animate, longPresses, pans, pinches, spokenActions, styleOf, taps, tell } from "../native";
import { asked, controls, field, on, phone, press, pressable, seedState, settle, show, type, words } from "../render";

/** The phone's own copy of the file and its renderer: what each page is drawn from, and the pages it can't draw. */
const pdf = { pages: 12, copies: 0, refuses: false, drawn: new Map<number, string>(), broken: new Set<number>() };
afterEach(() => {
  Object.assign(pdf, { pages: 12, copies: 0, refuses: false, drawn: new Map(), broken: new Set() });
});
function PdfView({ source, page, onError }: { source: string; page: number; onError: () => void }) {
  useEffect(() => {
    if (pdf.broken.has(page)) onError();
    pdf.drawn.set(page, source);
    return () => void pdf.drawn.delete(page);
  });
  return null;
}
mock.module("react-native-pdf-light", () => ({
  PdfView,
  PdfUtil: { getPageSizes: async () => Array(pdf.pages).fill({ width: 595, height: 842 }) },
}));
const source = await import("../../src/features/files/source");
mock.module("../../src/features/files/source", () => ({
  ...source,
  pdfCopy: async () => {
    if (pdf.refuses) throw new Error("no connection");
    return `file:///cache/${++pdf.copies}-plan.pdf`;
  },
}));
const { DocumentViewer } = await import("../../src/features/files/DocumentViewer");
const { revealOnOpen } = await import("../../src/features/live-files/talk/store");
const { RealtimeProvider } = await import("../../src/providers/realtime");
const { DOCK_VEIL } = await import("../../src/ui/field-surface");
const { ThemeSchemeOverride } = await import("../../src/ui/theme");

let made = 0;
/** A contract of twelve pages. `comments`: what was said about it, by page, at the middle of each. */
async function open({
  comments = [],
  scheme = "light",
  ...file
}: { comments?: number[]; scheme?: "light" | "dark" } & Partial<ArtifactDetail> = {}) {
  const id = `contract-${++made}`;
  const at = { channelId: `talk-${id}`, rootId: `root-${id}` };
  const state = seedState();
  const by = { type: "person" as const, id: "u-joao" };
  const said = (page: number) =>
    message({
      id: `on-${page}`,
      channelId: at.channelId,
      threadId: at.rootId,
      author: by,
      body: `About page ${page}`,
      meta: {
        liveRef: { artifactId: id, kind: "pdf", selection: { label: "Comment", page, mark: { x: 0.5, y: 0.5 } } },
      },
    });
  await show(
    <ThemeSchemeOverride scheme={scheme}>
      <RealtimeProvider>
        <DocumentViewer id={id} />
      </RealtimeProvider>
    </ThemeSchemeOverride>,
    {
      state,
      server: (api) => {
        state.messages.push(message({ id: at.rootId, channelId: at.channelId }), ...comments.map(said));
        api.artifacts.get = async () =>
          ({
            id,
            kind: "file",
            title: "Contract.pdf",
            version: 1,
            shownVersion: 1,
            inDrive: true,
            createdBy: by,
            updatedBy: by,
            updatedAt: "2026-10-12T13:00:00.000Z",
            audience: { kind: "workspace" },
            content: { kind: "file", name: "Contract.pdf", contentType: "application/pdf", size: 2_000_000 },
            conversation: { ...at, count: comments.length, lastAt: null, participants: [], working: false },
            ...file,
          }) as never;
      },
    },
  );
  await settle(12);
  await act(async () => animate());
  return { id, state, at };
}
/** The pages, which take the fingers by gestures of their own. */
function pages() {
  const el = [...document.querySelectorAll("[data-gesture]")].find((part) => pinches.get(part)?.length);
  if (!el) throw new Error("no pages to touch");
  return el;
}
/** The first page's middle, on a phone where nothing is laid out over it. */
const MIDDLE = { x: 195, y: 260 };
async function finger(how: "tap" | "hold") {
  await act(async () => {
    const at = pages();
    const [touch] = pans.get(at) ?? [];
    touch?.onBegin(MIDDLE);
    if (how === "tap") taps.get(at)?.[0]?.onDeactivate({ ...MIDDLE, canceled: false });
    else longPresses.get(at)?.[0]?.onActivate(MIDDLE);
    touch?.onFinalize();
  });
  await settle();
}
/** Which page the glass says one is on. */
const place = () => controls().find((name) => name.startsWith("Page "));

test("a finger held on a page asks about that spot of it, and a tap there opens what was asked", async () => {
  const { state, at } = await open();
  await finger("hold");
  await pass(100);
  const [ask = ""] = [...document.querySelectorAll("textarea, input")].map((el) => el.getAttribute("aria-label"));
  expect(ask).toStartWith("Ask ");
  expect(document.activeElement).toBe(field(ask as string));
  expect(words()).toContain("About page 1 of the PDF");
  await type(ask as string, "who pays for this?");
  await press("Send");
  await pass();
  const [[, , sent] = []] = asked(state, "chat.post") as [
    unknown,
    unknown,
    { liveRef: { selection: LiveSelection } },
  ][];
  const { page, mark } = sent?.liveRef.selection ?? {};
  expect([page, mark?.x, mark?.y.toFixed(1)]).toEqual([1, 0.5, "0.5"]);
  await finger("tap");
  expect(phone.opened.join()).toStartWith(`/chat/${at.channelId}?thread=${at.rootId}&m=srv-`);
});

test("a tap on what was said about a page opens it there, and its line in the conversation shows the page", async () => {
  const { id, at } = await open({ comments: [1, 9] });
  await finger("tap");
  expect(phone.opened).toEqual([`/chat/${at.channelId}?thread=${at.rootId}&m=on-1`]);
  expect(place()).toBe("Page 1 of 12");
  await act(async () => revealOnOpen(id, { label: "Comment", page: 9 }, "on-9"));
  await act(async () => animate());
  expect(place()).toBe("Page 9 of 12");
});

test("the page one is on turns the glass into the way through all of them, until one is back at reading", async () => {
  await open();
  expect(controls()).toContain("Page 1 of 12");
  await press("Page 1 of 12");
  // The conversation gives its place, and the number that brought this in takes it away.
  expect(controls().some((name) => name.startsWith("Ask "))).toBe(false);
  const through = on().getByRole("slider", { name: "Go to" });
  await act(async () => spokenActions.get(through)?.run("increment"));
  await act(async () => animate());
  expect(place()).toBe("Page 2 of 12");
  await press("Page 2 of 12");
  expect(controls().some((name) => name.startsWith("Ask "))).toBe(true);
  await press("Page 2 of 12");
  await finger("tap");
  expect(on().queryByRole("slider")).toBeNull();
});

test("in the dark the glass's words have a ground of their own, over pages that stay white", async () => {
  const grounds = () => [...document.querySelectorAll("*")].filter((el) => styleOf(el).opacity === DOCK_VEIL).length;
  await open();
  expect(grounds()).toBe(0);
  await open({ scheme: "dark" });
  expect(grounds()).toBe(1);
});

test("a page the phone can't draw says so where it is, and a tap on it tries it again", async () => {
  pdf.broken.add(0);
  await open();
  expect(words().split("Couldn't show this PDF")).toHaveLength(2);
  expect([...pdf.drawn.keys()]).toContain(1);
  expect(pdf.drawn.has(0)).toBe(false);
  pdf.broken.clear();
  await finger("tap");
  await settle(12);
  expect(words()).not.toContain("Couldn't show this PDF");
  expect(pdf.drawn.has(0)).toBe(true);
});

test("one that didn't come is asked for again", async () => {
  pdf.refuses = true;
  await open();
  expect(words()).toContain("Couldn't show this PDF");
  pdf.refuses = false;
  await press("Try again");
  await settle(12);
  expect(place()).toBe("Page 1 of 12");
});

test("one that came with no page to read, damaged or closed by a password, goes to another app", async () => {
  pdf.pages = 0;
  await open();
  expect(words()).toContain("Couldn't show this PDF");
  expect(words()).not.toContain("connection");
  expect(controls().filter((name) => name === "Try again" || name === "Send a copy")).toEqual(["Send a copy"]);
});

test("only the pages about the one read are drawn, from one copy on the phone, also once the app comes back", async () => {
  await open();
  await act(async () => focusManager.setFocused(false));
  await act(async () => focusManager.setFocused(true));
  await settle();
  expect(pdf.drawn.size).toBeLessThan(8);
  expect(new Set(pdf.drawn.values())).toEqual(new Set(["file:///cache/1-plan.pdf"]));
});

test("a PDF kept as plain bytes, with nobody to ask about it, keeps the way through its pages at its foot", async () => {
  await open({
    content: { kind: "file", name: "Contract.pdf", contentType: "application/octet-stream", size: 9 } as never,
  });
  expect(on().getByRole("slider", { name: "Go to" })).toBeTruthy();
  expect(controls().some((name) => name.startsWith("Ask "))).toBe(false);
  expect(pressable(/^Page /)).toBeNull();
  await finger("hold");
  expect(document.querySelector("textarea, input")).toBeNull();
});

test("a screen reader goes from page to page on the pages themselves", async () => {
  await act(async () => tell("screenReaderChanged", true));
  await open();
  const [reads] = on().getAllByRole("slider", { name: "Contract.pdf" });
  await act(async () => spokenActions.get(reads as Element)?.run("increment"));
  await act(async () => animate());
  expect(place()).toBe("Page 2 of 12");
  await act(async () => tell("screenReaderChanged", false));
});
