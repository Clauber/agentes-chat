import { describe, expect, test } from "bun:test";
import { followField } from "../../src/features/live-files/shared/field";

/**
 * What the field one writes in holds, and whose doing the caret it tells is (ADR 0339). Android moves a field's caret by
 * itself each time other words come into it, and tells that as it tells the person's own moves.
 */

const at = (start: number, end = start) => ({ start, end });

/** Android's field, its caret told four letters into "milk and eggs", which someone goes on writing. */
function written() {
  const field = followField(true);
  field.comes("milk and eggs", at(4), 0);
  field.tells(at(13), undefined, 10);
  field.asks(10);
  field.tells(at(4), undefined, 20);
  field.takes("milk and eggs today", at(4), 2000);
  return field;
}
const whose = (field: ReturnType<typeof followField>, start: number, end: number, now: number) =>
  field.tells(at(start, end), undefined, now).whose;

describe("whose doing the caret a field tells is", () => {
  test("it comes with its caret at the end of its words, wherever it was asked to be", () => {
    const field = followField(true);
    field.comes("milk and eggs", at(4), 0);
    expect(whose(field, 13, 13, 10)).toBe("system");
    expect(field.asks(10)).toEqual(at(4));
    expect(whose(field, 4, 4, 20)).toBe("app");
  });

  test("as other words come in it goes to its share of them, or stays as far from their end: the system's", () => {
    expect(whose(written(), 5, 5, 2010)).toBe("system");
    expect(whose(written(), 10, 10, 2010)).toBe("system");
    // By a key, or by the bar one slides a finger along: a place the system wouldn't have left it at.
    expect(whose(written(), 8, 8, 2010)).toBe("person");
    // Those words are in it since long ago.
    expect(whose(written(), 5, 5, 4000)).toBe("person");
  });

  test("what is chosen goes to its share of the words, both its ends", () => {
    const chosen = () => {
      const field = written();
      field.tells(at(9, 13), undefined, 3500);
      field.belongs(() => at(9, 13));
      field.takes("milk and eggs today, and bread", at(9, 13), 4000);
      return field;
    };
    expect(whose(chosen(), 14, 20, 4010)).toBe("system");
    expect(whose(chosen(), 9, 14, 4010)).toBe("person");
  });

  test("a finger that lifted says the place is the person's, wherever it is", () => {
    const field = written();
    field.taps(2010);
    expect(whose(field, 5, 5, 2012)).toBe("person");
    // The words are in now, and took the caret along from there: no finger told that.
    expect(whose(field, 7, 7, 2020)).toBe("system");
  });

  test("the place the app asked for may come after the person has moved on: they don't go back to it", () => {
    const field = written();
    field.asks(2010);
    field.taps(2020);
    expect(whose(field, 8, 8, 2022)).toBe("person");
    field.belongs(() => at(8));
    expect(whose(field, 4, 4, 2030)).toBe("system");
    expect(field.asks(2030)).toEqual(at(8));
    expect(whose(field, 8, 8, 2040)).toBe("app");
  });

  test("the iPhone tells only of the person's moves, and in which words", () => {
    const field = followField(false);
    field.comes("milk and eggs", at(4), 0);
    field.takes("milk and eggs today", at(4), 10);
    expect(field.tells(at(5), "milk and eggs", 20)).toEqual({ whose: "person", said: "milk and eggs" });
    expect(field.tells(at(4), "milk and eggs today", 30).whose).toBe("app");
  });
});

describe("the words a field holds", () => {
  test("a place is told in the words before the ones still on their way", () => {
    const field = written();
    field.taps(2005);
    expect(field.tells(at(9), undefined, 2006)).toEqual({ whose: "person", said: "milk and eggs" });
    // A second tap brought them no nearer.
    field.taps(2010);
    expect(field.tells(at(12), undefined, 2011).said).toBe("milk and eggs");
    // The system moved it as they came.
    expect(field.tells(at(18), undefined, 2020)).toEqual({ whose: "system", said: "milk and eggs" });
    field.taps(2200);
    expect(field.tells(at(6), undefined, 2201).said).toBe("milk and eggs today");
  });

  test("the place the app asked for is among the words it came with", () => {
    const field = written();
    field.asks(2005);
    expect(field.tells(at(4), undefined, 2010)).toEqual({ whose: "app", said: "milk and eggs today" });
  });

  test("of two changes on their way the first to come moves the caret, and a tap then is in its words", () => {
    const field = written();
    field.takes("Oi, milk and eggs today", at(8), 2005);
    expect(whose(field, 10, 10, 2020)).toBe("system");
    field.taps(2030);
    // Where the caret belongs in the words yet to come: in the ones it holds, that is another place.
    expect(field.tells(at(8), undefined, 2031)).toEqual({ whose: "person", said: "milk and eggs today" });
  });

  test("a tap long after others wrote is in what they wrote, though the field told nothing of it", () => {
    const field = written();
    field.taps(4000);
    expect(field.tells(at(16), undefined, 4001).said).toBe("milk and eggs today");
  });

  test("what is typed is typed over the words drawn last, unless they came while it was being typed", () => {
    const typed = (next: string, now: number) => {
      const field = followField(true);
      field.comes("um bolo", at(7), 0);
      field.takes("um bolo bom", at(7), 900);
      return field.typed(next, now).was;
    };
    expect(typed("um bolo bom!", 1000)).toBe("um bolo bom");
    expect(typed("um bolos", 1000)).toBe("um bolo");
    // Delete, over what someone else has just written, leaves the words as they were before it.
    expect(typed("um bolo", 1000)).toBe("um bolo bom");
    // By now the last ones are in it, whatever was done to them.
    expect(typed("um bolos", 3000)).toBe("um bolo bom");
  });

  test("letters typed one after another were typed where the field's caret was, wherever the system left it", () => {
    const field = written();
    field.tells(at(10), undefined, 2010);
    expect(field.typed("milk and e!ggs today", 2020).at).toEqual(at(10));
    expect(field.typed("milk and e!?ggs today", 2030).at).toEqual(at(11));
  });
});
