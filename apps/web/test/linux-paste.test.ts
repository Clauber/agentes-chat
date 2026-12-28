import { afterEach, beforeEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { restoreImagePaste } from "../src/lib/linux-paste";

// What the DOM of tests lacks: a clipboard that only the browser fills, and events the person made.
const real = {
  clipboard: navigator.clipboard,
  DataTransfer: globalThis.DataTransfer,
  Event: globalThis.ClipboardEvent,
};
let reads = 0;
let stop = () => {};
const clipboardHolds = (types: string[]) =>
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      read: async () => {
        reads += 1;
        return [{ types, getType: async () => new Blob(["png"], { type: "image/png" }) }];
      },
    },
  });

beforeEach(() => {
  reads = 0;
  globalThis.DataTransfer = class {
    files: File[] = [];
    items = Object.assign([] as { kind: string }[], {
      add: (file: File) => {
        this.files.push(file);
      },
    });
    getData = () => "";
  } as unknown as typeof DataTransfer;
  globalThis.ClipboardEvent = class extends Event {
    clipboardData: DataTransfer | null;
    constructor(type: string, init: ClipboardEventInit = {}) {
      super(type, init);
      this.clipboardData = init.clipboardData ?? null;
    }
  } as unknown as typeof ClipboardEvent;
  stop = restoreImagePaste();
});
afterEach(() => {
  stop();
  document.body.replaceChildren();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: real.clipboard });
  Object.assign(globalThis, { DataTransfer: real.DataTransfer, ClipboardEvent: real.Event });
});

/** A paste the person made into a new box, and the files of the pastes that reach it. */
async function paste({ text = "", files = [] as File[], trusted = true } = {}) {
  const box = document.body.appendChild(document.createElement("textarea"));
  const got: string[] = [];
  box.addEventListener("paste", (e) => {
    for (const file of Array.from((e as ClipboardEvent).clipboardData?.files ?? []))
      got.push(`${file.name} ${file.type} ${file.size}`);
  });
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    isTrusted: { value: trusted },
    clipboardData: { value: { files, items: [], getData: (type: string) => (type === "text/plain" ? text : "") } },
  });
  box.dispatchEvent(event);
  await new Promise((done) => setTimeout(done, 0));
  return got;
}

test("a picture the paste left out arrives where it was pasted", async () => {
  clipboardHolds(["image/png"]);
  expect(await paste()).toEqual(["image.png image/png 3"]);
  expect(reads).toBe(1);
});

test("text, files the paste already has and pastes no person made never read the clipboard", async () => {
  clipboardHolds(["image/png"]);
  expect(await paste({ text: "oi" })).toEqual([]);
  expect(await paste({ files: [new File(["abcd"], "a.png", { type: "image/png" })] })).toEqual(["a.png image/png 4"]);
  expect(await paste({ trusted: false })).toEqual([]);
  expect(reads).toBe(0);
});

test("a clipboard with no picture, or one that refuses, leaves the paste as it was", async () => {
  clipboardHolds([]);
  expect(await paste()).toEqual([]);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { read: () => Promise.reject(new DOMException("no", "NotAllowedError")) },
  });
  expect(await paste()).toEqual([]);
});
