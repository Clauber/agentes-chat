import { describe, expect, spyOn, test } from "bun:test";
import { deleteBlocks, readDocument, setDocumentSource, writeDocument } from "@agenteschat/live/document";
import type * as Y from "yjs";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { fakeLiveOf } from "../../../web/test/fake-api";
import { caretsStay, drawnOn, JOAO, me, open, p, saved, writes } from "../document";
import { asKeysGo, caughtUp, hand } from "../live";
import { animate, given, places } from "../native";
import {
  ADA_ID,
  asked,
  controls,
  on,
  phone,
  press,
  pressable,
  seedState,
  settle,
  tell,
  toPress,
  type,
  words,
} from "../render";

const { caretOf } = await import("../../src/features/live-files/document/blocks");
const { wordsOf } = await import("../../src/features/live-files/document/edits");
const { revealOnOpen } = await import("../../src/features/live-files/talk/store");

caretsStay();

const scroller = () => {
  const el = [...document.querySelectorAll("div")].find((one) => given.get(one)?.onContentSizeChange);
  if (!el) throw new Error("nothing scrolls");
  return el;
};
/** The page is as tall as the phone, with the bar over it and the glass at its foot. */
const isTall = () =>
  act(
    async () =>
      void given.get(scroller())?.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } }),
  );

describe("writing", () => {
  test("a tap on words writes in them, Return goes on under them, and leaving gives the page back", async () => {
    const page = await open([p("a", "Buy flour"), p("b", "Call Ana")]);
    await press("Buy flour");
    expect(hand.shown).toBe("Buy flour|");
    await hand.type(" now");
    await hand.return();
    await hand.type("Then sugar");
    await caughtUp();
    expect(saved(page)).toBe("Buy flour now\n\nThen sugar\n\nCall Ana");
    expect(me(page)?.mode).toBe("editing");
    await press("Done");
    expect(controls()).toContain("Then sugar");
    expect(controls()).toContain("Ask Ada for a change");
    await caughtUp();
    expect(me(page)?.mode).toBe("viewing");
  });

  test("the keyboard goes first, and the page changes once the glass is on its way down with it", async () => {
    await open([p("a", "Buy flour")]);
    const writes = () => !controls().includes("Ask Ada for a change") || controls().includes("Done");
    await press("Buy flour");
    await caughtUp();
    expect(await asKeysGo(() => press("Done"), writes)).toBe(true);
    expect(writes()).toBe(false);
    // A link's address put away with its keyboard ends the writing too.
    await press("Buy flour");
    await press("Add a link");
    await caughtUp();
    const away = () => act(async () => (document.activeElement as HTMLElement).blur());
    expect(await asKeysGo(away, () => pressable("Add the link") !== null)).toBe(true);
    expect(writes()).toBe(false);
  });

  test("the caret goes to the word under the finger", async () => {
    await open([p("a", "Buy flour and sugar")]);
    const row = toPress("Buy flour and sugar");
    await drawnOn(row, "Buy flour ", "and sugar");
    // Their second line is under the finger, which comes down at the window's corner.
    for (const el of row.querySelectorAll("*")) places.set(el, () => [-40, 52]);
    await press(row);
    expect(hand.shown).toBe("Buy flour |and sugar");
  });

  test("a tap told late, as it was before someone else's words came in, is among its own", async () => {
    const page = await open([p("a", "Buy flour")]);
    await press("Buy flour");
    await hand.choose(6);
    await hand.choose(3, 3, async () => {
      writes(page, "a", 0, "Please ");
      await caughtUp();
    });
    expect(hand.shown).toBe("Please Buy| flour");
    writes(page, "a", 0, "Ana, ");
    await caughtUp();
    expect(hand.shown).toBe("Ana, Please Buy| flour");
  });

  test("code keeps its lines, and takes no marks", async () => {
    const page = await open([{ type: "code_block", id: "a", text: "let a" }]);
    await press("let a");
    expect(controls()).toEqual(expect.arrayContaining(["Bold (off)", "Italic (off)", "Add a link (off)"]));
    await hand.return();
    await hand.type("let b");
    await caughtUp();
    expect(readDocument(page.doc())).toMatchObject([{ type: "code_block", text: "let a\nlet b" }]);
  });

  test("the agent's face in the glass asks about the words chosen", async () => {
    const state = seedState();
    const conversation = {
      channelId: "talk",
      rootId: "root",
      count: 0,
      lastAt: null,
      participants: [],
      working: false,
    };
    const page = await open([p("a", "Buy flour")], { state, file: { conversation } });
    await press("Buy flour");
    await hand.choose(4, 9);
    await press("Ask Ada for a change");
    await type("Ask Ada for a change", "Make it organic");
    await press("Send");
    const [, , sent] = asked(state, "chat.post")[0] ?? [];
    expect(sent).toMatchObject({
      body: "@ada Make it organic",
      liveRef: { artifactId: page.id, selection: { block: "a", text: "flour" } },
    });
  });

  test("a finger under the words goes on after them, and what it opened goes again when nothing comes of it", async () => {
    const page = await open([p("a", "Buy flour")]);
    await press("Add a paragraph");
    expect(hand.shown).toBe("|");
    await press("Done");
    await caughtUp();
    expect(saved(page)).toBe("Buy flour");
    await press("Add a paragraph");
    await hand.type("Then sugar");
    await press("Done");
    await caughtUp();
    expect(saved(page)).toBe("Buy flour\n\nThen sugar");
  });
});

describe("with others in it", () => {
  test("the words I am in going, or the document turning read-only, ends the writing", async () => {
    const page = await open([p("a", "Buy flour"), p("b", "Call Ana"), p("c", "Pay rent")]);
    await press("Buy flour");
    page.server.edit(page.id, (doc: Y.Doc) => void deleteBlocks(doc, "a", undefined, null));
    await caughtUp();
    expect(controls()).toContain("Ask Ada for a change");
    await press("Call Ana");
    expect(hand.shown).toBe("Call Ana|");
    page.server.setMode(page.id, "view");
    await caughtUp();
    expect(controls()).toEqual(["Share", "More options", "Ask Ada"]);
    expect(words()).toContain("Read-only");
    // Free to change again, the page waits for a finger.
    page.server.setMode(page.id, "edit");
    await caughtUp();
    expect(controls()).toContain("Call Ana");
  });

  test("everyone else is named where they are", async () => {
    const page = await open([p("a", "Buy flour"), p("b", "Call Ana")]);
    const at = wordsOf(page.doc(), "a");
    await page.here(JOAO, { mode: "editing", cursorPm: at ? caretOf(at, { start: 3, end: 3 }) : null });
    await page.here({ kind: "agent", id: ADA_ID }, { mode: "editing", sel: { document: ["b"] } });
    await drawnOn(document.body, "Buy flour");
    expect(toPress(/Buy flour/).textContent).toContain("João");
    expect(toPress(/Call Ana/).textContent).toContain("Ada");
    // Written in, the words keep theirs.
    await press(/Buy flour/);
    await drawnOn(document.body, "Buy flour");
    expect(document.body.textContent).toContain("João");
    await page.here(JOAO, null);
    expect(document.body.textContent).not.toContain("João");
  });

  test("whoever one follows takes the page to where they write, until one goes on by oneself", async () => {
    // With his name on the one he is at.
    const tops = { "Line 1.": -200, "Line 3.": 300, "Line 5.": 400, "Line 9.": 1200 };
    const stands = spyOn(places, "get").mockImplementation((el) => {
      const [, top] = Object.entries(tops).find(([line]) => el.textContent?.startsWith(line)) ?? [];
      return top === undefined ? undefined : () => [top, 26];
    });
    const went = spyOn(HTMLElement.prototype, "scrollTo");
    const page = await open(Array.from({ length: 12 }, (_, i) => p(`b${i}`, `Line ${i}.`)));
    const writesIn = async (block: string) => {
      await page.here(JOAO, { mode: "editing", sel: { document: [block] } });
      await settle();
    };
    await isTall();
    await writesIn("b3");
    await press("João is writing, Follow");
    await caughtUp();
    expect(words()).toContain("Following João");
    // In sight already, and the page keeps still as they go on under it.
    await writesIn("b5");
    expect(went).not.toHaveBeenCalled();
    await writesIn("b9");
    await writesIn("b1");
    expect(went).toHaveBeenCalledTimes(2);
    await act(async () => void given.get(scroller())?.onScrollBeginDrag({}));
    expect(words()).not.toContain("Following João");
    await writesIn("b9");
    expect(went).toHaveBeenCalledTimes(2);
    await press("João is writing, Follow");
    await caughtUp();
    await press("Line 5.");
    await press("Done");
    await caughtUp(300);
    expect(words()).not.toContain("Following João");
    stands.mockRestore();
    went.mockRestore();
  });
});

describe("a tap", () => {
  test("of who only reads does nothing", async () => {
    await open([p("a", "Buy flour")], { mode: "view" });
    await press(on().getByText("Buy flour"));
    expect(document.activeElement).toBe(document.body);
    expect(controls()).toEqual(["Share", "More options", "Ask Ada"]);
  });

  test("on a table opens it whole", async () => {
    const cell = (text: string) => ({ blocks: [p("", text) as never] });
    await open([
      p("a", "Prices"),
      {
        type: "table",
        id: "t",
        header: true,
        rows: [
          [cell("Item"), cell("Cost")],
          [cell("Flour"), cell("4")],
        ],
      },
    ]);
    await press("Table, 1 row");
    expect(phone.opened).toEqual(["/table"]);
  });
});

describe("opening", () => {
  const many = Array.from({ length: 120 }, (_, i) => p(`b${i}`, `Line ${i}.`));

  test("a long document comes as it is read", async () => {
    await open(many);
    const tall = async (height: number) => {
      await act(async () => {
        const hears = given.get(scroller());
        hears?.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 800 } } });
        hears?.onContentSizeChange(390, height);
        animate();
      });
      await settle();
    };
    const drawn = () => Number(words().match(/Line (\d+)\.(?!.*Line)/)?.[1]);
    await tall(5000);
    expect(drawn()).toBe(13);
    // Its end came near, and the page is still sliding in.
    await tall(900);
    expect(drawn()).toBe(13);
    await caughtUp(1000);
    expect(drawn()).toBe(53);
    await tall(4000);
    expect(drawn()).toBe(53);
    await tall(1000);
    await tall(1100);
    expect(drawn()).toBe(119);
  });

  // In a call the page stands under the call's bar, lower in the window.
  test.each([0, 106])("a message about a part brings that part, once the page is still, %d down", async (down) => {
    const at = spyOn(places, "get").mockImplementation((el) =>
      el.textContent === "Line 80." ? () => [down + 6000, 26] : () => [down, 844],
    );
    const went = spyOn(HTMLElement.prototype, "scrollTo");
    const { id } = await open(many);
    await isTall();
    await tell(() => revealOnOpen(id, { kind: "document", block: "b80" } as never, "m"));
    expect(words()).not.toContain("Line 80.");
    await caughtUp(1000);
    expect(words()).toContain("Line 80.");
    // A third of the way down the room there is.
    const [[to] = []] = went.mock.calls as unknown as [{ y: number }][];
    expect(to?.y).toBeGreaterThan(6000 - 844 * 0.4);
    expect(to?.y).toBeLessThan(6000 - 844 * 0.3);
    at.mockRestore();
    went.mockRestore();
  });

  test("one with nothing in it says where to write, and one brought from a file says which", async () => {
    await open([p("a")], {
      init: (doc) => {
        writeDocument(doc, [p("a")], null);
        setDocumentSource(doc, { name: "menu.docx" }, null);
      },
    });
    expect(words()).toContain("menu.docx");
    await press("Write here");
    expect(hand.shown).toBe("|");
  });

  test("while it is on its way there are no words to write in, and they come in once it is here", async () => {
    let comes = () => {};
    await open([p("a", "Buy flour")], {
      server: (api) => {
        const live = fakeLiveOf.get(api)?.server;
        const { state } = api.live;
        if (live) live.holdReady = true;
        api.live.state = (...args) =>
          new Promise((done) => {
            comes = () => done(state(...args));
          });
      },
    });
    expect(on().getByLabelText("Loading").getAttribute("aria-busy")).toBe("true");
    expect(controls()).toEqual(["Share", "More options", "Ask Ada for a change"]);
    await tell(() => comes());
    expect(controls()).toContain("Buy flour");
    expect(on().queryByLabelText("Loading")).toBeNull();
  });

  test("another kind of file goes to its own screen", async () => {
    const page = await open([p("a", "Buy flour")], { file: { kind: "spreadsheet" } });
    expect(phone.opened).toEqual([{ pathname: "/spreadsheet/[id]", params: { id: page.id } }]);
  });

  test("a document one lost is said so, and can still be left", async () => {
    const page = await open([p("a", "Buy flour")]);
    page.server.closeSockets(page.id, 4404);
    await caughtUp();
    expect(words()).not.toContain("Buy flour");
    expect(words()).toContain("This file doesn't exist or wasn't shared with you");
    expect(controls()).toEqual(["Back to the Drive"]);
  });
});
