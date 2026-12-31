/** Choosing across a document's blocks on the phone (ADR 0339): with a finger, and what is done with what it chose. */
import { describe, expect, spyOn, test } from "bun:test";
import { type DocBlock, deleteBlocks, readDocument } from "@agenteschat/live/document";
import type * as Y from "yjs";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { JOAO, laidOut, lit, me, open, p, rests, saved, takesEnd, writes } from "../document";
import { caughtUp, hand, passing } from "../live";
import { animate, frames, given, goesBack, goTo, places, scroll, scrolled, tell } from "../native";
import {
  actionsOf,
  asked,
  controls,
  on,
  phone,
  press,
  pressAction,
  pressable,
  seedState,
  settle,
  toPress,
  type,
  words,
} from "../render";

const { revealOnOpen } = await import("../../src/features/live-files/talk/store");

const LIST = [p("a", "Buy flour"), p("b", "Call Ana"), p("c", "Pay João")];
const TOOLS = ["Text style, Text", "Bold", "Italic", "Copy text", "Delete", "Ask Ada for a change", "Done"];
const cell = (text: string) => ({ blocks: [p("", text) as never] });
const PRICES: DocBlock = {
  type: "table",
  id: "t",
  header: true,
  rows: [
    [cell("Item"), cell("Cost")],
    [cell("Flour"), cell("4")],
  ],
};

/** Holds the first of these and slides to the last. */
async function chooses(from: string, to = from) {
  const finger = await rests(from);
  if (!finger) throw new Error("no finger chooses there");
  if (to !== from) await finger.goes(to);
  await finger.lifts();
}
/** The words of its line that a round handle stands after. */
const after = (side: "from" | "to") =>
  on().getByTestId(`choice-${side}`).closest("[data-gesture]")?.parentElement?.textContent?.replaceAll("\u00a0", " ");
/** A tap beside the tools, with something chosen: the page hears it and no block does. */
const tapsAway = () => {
  const over = [...document.querySelectorAll("div")].find((el) => {
    const props = given.get(el);
    return props?.onPress && props.accessible === false;
  });
  if (!over) throw new Error("nothing on the page hears a tap");
  return press(over);
};

describe("a finger", () => {
  test("that rests on a paragraph chooses it, then the ones it goes over, and the handles go on by words", async () => {
    await open([...LIST, p("d", "Send the menu")]);
    const finger = await rests("Ana");
    expect(lit()).toEqual(["Call Ana"]);
    await finger?.goes("João");
    expect(lit()).toEqual(["Call Ana", "Pay João"]);
    // Past where it landed it goes the other way, and what it held stays.
    await finger?.goes("flour");
    expect(lit()).toEqual(["Buy flour", "Call Ana"]);
    await finger?.lifts();
    expect(controls().slice(-7)).toEqual(TOOLS);

    const last = await takesEnd("to", "Ana");
    // The other end has to wait for this finger.
    await expect(takesEnd("from", "Buy")).rejects.toThrow();
    await last.goes("the");
    expect(lit()).toEqual(["Buy flour", "Call Ana", "Pay João", "Send the"]);
    expect([after("from"), after("to")]).toEqual(["", "Send the"]);
    // Past the other end, whose word stays.
    await last.goes("Buy");
    expect(lit()).toEqual(["Buy"]);
    await last.lifts();
    const first = await takesEnd("from", "Buy");
    await first.goes("Pay");
    expect(lit()).toEqual(["Buy flour", "Call Ana", "Pay"]);
    // Over all of the words or under them, it is at their very start or end.
    await first.goes({ x: 60, y: -20 });
    expect(lit()).toEqual(["Buy"]);
    await first.goes({ x: 5, y: 700 });
    expect(lit()).toEqual(["Buy flour", "Call Ana", "Pay João", "Send the menu"]);
  });

  test("has nothing to choose under the last words, nor where nothing is written yet", async () => {
    await open(LIST);
    await (await rests({ x: 20, y: 700 }))?.lifts();
    expect(lit()).toEqual([]);
    expect(controls()).toContain("Ask Ada for a change");
    await open([p("a")]);
    expect(await rests({ x: 20, y: 30 })).toBeNull();
    await press("More options");
    expect(controls()).not.toContain("Select all");
  });

  test("that lands on a page going by only stops it", async () => {
    await open(LIST);
    const told = (...events: string[]) =>
      act(async () => {
        for (const eventName of events) scroll({ eventName, contentOffset: { x: 0, y: 0 } });
      });
    await told("onScrollEndDrag", "onMomentumScrollBegin");
    expect(await rests("Ana")).toBeNull();
    await told("onMomentumScrollEnd");
    await caughtUp(80);
    expect(await rests("Ana")).not.toBeNull();
  });

  test("resting in the words one writes in is their field's, and elsewhere it ends the writing", async () => {
    const page = await open(LIST);
    await press("Buy flour");
    await hand.type("!");
    expect(await rests("flour")).toBeNull();
    const finger = await rests("Ana");
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    await finger?.lifts();
    expect(document.activeElement).toBe(document.body);
    expect(lit()).toEqual(["Call Ana"]);
    expect(controls().slice(-7)).toEqual(TOOLS);
    await caughtUp();
    expect(saved(page)).toContain("Buy flour!");
    // Read again, they are chosen as any others.
    await chooses("flour!");
    expect(lit()).toEqual(["Buy flour!"]);
  });

  /** A page of forty lines, 2000 points tall in a window of 844. Gives what scrolls. */
  const openTall = async () => {
    await open(Array.from({ length: 40 }, (_, i) => p(`b${i}`, `Line ${i}.`)));
    await caughtUp(1000);
    const scroller = [...document.querySelectorAll("div")].find((el) => given.get(el)?.onContentSizeChange);
    for (const height of [900, 2000]) {
      await act(async () => {
        const heard = given.get(scroller as Element);
        heard?.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } });
        heard?.onContentSizeChange(390, height);
        animate();
      });
      await settle();
    }
    return given.get(scroller as Element);
  };

  test("near an end of what is in sight takes the page along, and chooses what comes under it", async () => {
    await openTall();
    const finger = await rests("Line 10.");
    scrolled.length = 0;
    await act(async () => frames(30));
    expect(scrolled).toEqual([]);
    // The glass at the foot covers what is under it: near that is near the end.
    await finger?.goes({ x: 30, y: 530 });
    const before = lit().length;
    await act(async () => frames(60));
    await caughtUp(20);
    expect(scrolled.at(-1)?.y).toBeGreaterThan(100);
    expect(lit().length).toBeGreaterThan(before + 2);
    // As far as the page goes and no further.
    await act(async () => frames(600));
    expect(scrolled.at(-1)?.y).toBe(2000 - 844);
    await finger?.lifts();
    scrolled.length = 0;
    await act(async () => frames(30));
    expect(scrolled).toEqual([]);
  });

  test("that lifts over the glass has what it chose last come out from under it", async () => {
    const page = await openTall();
    const went = spyOn(HTMLElement.prototype, "scrollTo");
    try {
      await chooses("Line 5.", "Line 8.");
      expect(went).not.toHaveBeenCalled();
      await chooses("Line 12.", "Line 20.");
      expect(went).toHaveBeenCalledTimes(1);
      // The words' own row, from where it is laid out to where it ends up in the window: over the glass, all of it.
      const [[to] = []] = went.mock.calls as unknown as [{ y: number }][];
      const row = given.get(toPress("Line 20.")) && toPress("Line 20.");
      const [top = 0, height = 0] = places.get(row as Element)?.() ?? [];
      expect(top + height - (to?.y ?? 0)).toBeLessThan(844 - 48 - 16);
      went.mockClear();
      const last = await takesEnd("to", "20.");
      await last.goes("Line 21.");
      await last.lifts();
      expect(went).toHaveBeenCalledTimes(1);
      // Gone down to by the finger itself, the same line has nothing over it.
      went.mockClear();
      page?.onScroll({ nativeEvent: { contentOffset: { x: 0, y: 300 } } });
      await chooses("Line 18.", "Line 21.");
      expect(went).not.toHaveBeenCalled();
    } finally {
      went.mockRestore();
    }
  });

  test("that taps anywhere in the words, or the phone's way back, only lets go of it", async () => {
    await open(LIST);
    await chooses("flour");
    await tapsAway();
    expect(lit()).toEqual([]);
    expect(document.activeElement).toBe(document.body);
    expect(controls()).toContain("Ask Ada for a change");
    await chooses("flour");
    await act(async () => void goesBack());
    expect(lit()).toEqual([]);
    expect(phone.back).toBe(0);
  });
});

describe("what is chosen", () => {
  test("is copied as it reads, a blank line between its paragraphs, and stays chosen", async () => {
    await open(LIST);
    await chooses("flour", "Ana");
    await press("Copy text");
    expect(phone.copied).toEqual(["Buy flour\n\nCall Ana"]);
    expect(lit()).toEqual(["Buy flour", "Call Ana"]);
  });

  test("turns bold and into a list all together, one step of the undo each", async () => {
    const page = await open(LIST);
    await chooses("flour", "Ana");
    await press("Bold");
    await press("Text style, Text");
    await press("Bulleted list");
    await caughtUp();
    expect(saved(page)).toBe("- **Buy flour**\n- **Call Ana**\n\nPay João");
    expect(lit()).toEqual(["Buy flour", "Call Ana"]);
    await press("More options");
    await press("Undo");
    await caughtUp();
    expect(saved(page)).toBe("**Buy flour**\n\n**Call Ana**\n\nPay João");
  });

  test("goes at a tap, and one more brings it back", async () => {
    const page = await open(LIST);
    await chooses("flour", "Ana");
    await press("Delete");
    await caughtUp();
    expect(saved(page)).toBe("Pay João");
    expect(controls()).toContain("Ask Ada for a change");
    // Whatever was done since goes with it.
    await chooses("João");
    await press("Bold");
    await press("Undo");
    await caughtUp();
    expect(saved(page)).toBe("Buy flour\n\nCall Ana\n\nPay João");
  });

  test("goes to the file's agent with where it begins and ends, and serves until it is sent", async () => {
    const state = seedState();
    const conversation = {
      channelId: "talk",
      rootId: "root",
      count: 0,
      lastAt: null,
      participants: [],
      working: false,
    };
    const page = await open(LIST, { state, file: { conversation } });
    await chooses("flour", "Ana");
    await press("Ask Ada for a change");
    expect(lit()).toEqual(["Buy flour", "Call Ana"]);
    // Put away with nothing sent, it is back in one's hands.
    await act(async () => (document.activeElement as HTMLElement).blur());
    await caughtUp();
    expect(controls().slice(-7)).toEqual(TOOLS);
    // Something else chosen meanwhile puts it away too.
    await press("Ask Ada for a change");
    await chooses("João");
    expect(document.activeElement).toBe(document.body);
    expect(controls().slice(-7)).toEqual(TOOLS);
    await chooses("flour", "Ana");
    await press("Ask Ada for a change");
    await type("Ask Ada for a change", "Make them shorter");
    await press("Send");
    expect(asked(state, "chat.post")[0]?.[2]).toMatchObject({
      body: "@ada Make them shorter",
      liveRef: { artifactId: page.id, selection: { block: "a", toBlock: "b", text: "Buy flour Call Ana" } },
    });
    expect(lit()).toEqual([]);
  });

  test("keeps to its own words while others write around them, and is let go of once they are gone", async () => {
    const page = await open(LIST);
    await chooses("flour", "Ana");
    const end = await takesEnd("from", "Buy");
    await end.goes("flour");
    await end.lifts();
    expect(after("from")).toBe("Buy ");
    writes(page, "a", 0, "Please ");
    page.server.edit(page.id, (doc: Y.Doc) => void deleteBlocks(doc, "b", undefined, null));
    await caughtUp();
    expect(lit()).toEqual(["flour"]);
    expect(me(page)?.sel?.document).toEqual(["a", "b"]);
    page.server.edit(page.id, (doc: Y.Doc) => void deleteBlocks(doc, "a", undefined, null));
    await caughtUp();
    expect(lit()).toEqual([]);
    expect(me(page)?.sel).toBeUndefined();
    expect(controls()).toContain("Ask Ada for a change");
  });

  test("by who only reads is said in the glass, and copied, and nothing more", async () => {
    const page = await open(LIST, { mode: "view", file: { myAccess: "view" } });
    await chooses("flour", "Ana");
    expect(controls().slice(-3)).toEqual(["Ask Ada", "Copy text", "Done"]);
    expect(words()).toContain("Buy flour Call Ana");
    await press("Done");
    expect(lit()).toEqual([]);
    expect(saved(page)).toBe("Buy flour\n\nCall Ana\n\nPay João");
  });

  test("of what isn't words is all of it: a table, a line, a picture", async () => {
    const page = await open([
      p("a", "Prices"),
      PRICES,
      { type: "horizontal_rule", id: "l" } as DocBlock,
      { type: "image", id: "i", asset: "x", alt: "The shop" } as DocBlock,
    ]);
    await chooses("Table");
    expect(lit()).toHaveLength(1);
    await press("Copy text");
    expect(phone.copied.at(-1)).toBe("Item\tCost\nFlour\t4");
    await press("Done");
    // A tap on what isn't written in chooses it too.
    await press(toPress("Line"));
    expect(controls().slice(-2)).toEqual(["Delete", "Done"]);
    await press("Delete");
    await caughtUp();
    expect(readDocument(page.doc()).map((b) => b.type)).toEqual(["paragraph", "table", "image"]);
  });
});

test("the words in one's hands go from the keyboard to being chosen, and all of a document from its menu", async () => {
  const page = await open(LIST);
  await press("Buy flour");
  await hand.choose(4, 9);
  // One row of tools turns into the other: what the glass says at rest never shows in between.
  expect(await passing(() => press("Select text"))).not.toContain("Ask Ada for a change");
  expect(document.activeElement === document.body).toBe(true);
  expect(lit()).toEqual(["flour"]);
  // What the others in the file last hear is what is chosen, not that the writing ended.
  expect(me(page)?.sel?.document).toEqual(["a"]);
  await press("Done");
  await press("Call Ana");
  await hand.choose(2);
  await press("Select text");
  expect(lit()).toEqual(["Call Ana"]);
  await press("More options");
  await press("Select all");
  expect(lit()).toEqual(["Buy flour", "Call Ana", "Pay João"]);
});

test("all, asked of the system's own menu in a paragraph, is all of the document", async () => {
  await open(LIST);
  const keysUp = (up: boolean) => act(async () => goTo({ keyboard: up }));
  await keysUp(true);
  await press("Call Ana");
  // Two taps on the only word there is choose that word, and the keyboard moves the caret with no finger on the words.
  await hand.choose(0, 8);
  expect([hand.shown, lit()]).toEqual(["|Call Ana|", []]);
  await caughtUp(450);
  await hand.moves(3);
  expect([hand.shown, lit()]).toEqual(["Cal|l Ana", []]);
  // With keys of one's own, what is typed next goes over what is chosen: it stays the field's.
  await keysUp(false);
  await hand.moves(0, 8);
  expect([hand.shown, lit()]).toEqual(["|Call Ana|", []]);
  await hand.moves(3);
  await keysUp(true);
  await hand.moves(0, 8);
  await caughtUp();
  expect(document.activeElement === document.body).toBe(true);
  expect(lit()).toEqual(["Buy flour", "Call Ana", "Pay João"]);
});

test("choosing by oneself ends going along with someone", async () => {
  const page = await open(LIST);
  await page.here(JOAO, { mode: "editing", sel: { document: ["c"] } });
  await caughtUp();
  await press("João is writing, Follow");
  await caughtUp();
  expect(words()).toContain("Following João");
  await chooses("flour");
  await press("Done");
  expect(words()).not.toContain("Following João");
});

test("a message about several blocks shows all of them", async () => {
  const { id } = await open(LIST);
  await caughtUp(1000);
  await act(async () => revealOnOpen(id, { kind: "document", block: "a", toBlock: "b" } as never, "m"));
  await settle();
  expect(lit()).toEqual(["[Buy flour]", "[Call Ana]"]);
});

test("a screen reader chooses a block by itself, and up to another by pressing that one", async () => {
  await open(LIST);
  await act(async () => tell("screenReaderChanged", true));
  expect(actionsOf("Buy flour")).toEqual(["Ask Ada for a change", "Copy text", "Select", "Delete"]);
  expect(await rests("Buy flour")).toBeNull();
  await pressAction("Buy flour", "Select");
  await laidOut();
  expect(on().queryAllByTestId("choice-to")).toHaveLength(0);
  expect(given.get(toPress("Pay João"))?.accessibilityHint).toBe("Selects up to here");
  await press("Pay João");
  expect(lit()).toEqual(["Buy flour", "Call Ana", "Pay João"]);
  await press("Copy text");
  expect(phone.copied).toEqual(["Buy flour\n\nCall Ana\n\nPay João"]);
  await press("Done");
  await pressAction("Call Ana", "Delete");
  expect(pressable("Call Ana")).toBeNull();
  // The last note leaves before this one comes.
  await caughtUp(500);
  await press("Undo");
  expect(pressable("Call Ana")).not.toBeNull();
  await act(async () => tell("screenReaderChanged", false));
});
