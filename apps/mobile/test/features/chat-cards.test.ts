import { describe, expect, test } from "bun:test";
import { files, read } from "../../../web/test/ratchet";
import { hidesBody, workPlaceOf } from "../../src/features/chat/logic";
import { message } from "./fixtures";

describe("a done reply's work says itself on its name's line, its lines before the words", () => {
  test("where its quiet line stands, look by look (`workPlaceOf`)", () => {
    // On the name's line: right after the name in Bolhas, after the time in the other looks.
    expect(workPlaceOf("bubbles", true)).toBe("name");
    expect(workPlaceOf("comfortable", true)).toBe("time");
    expect(workPlaceOf("left", true)).toBe("time");
    // A row with no name's line (a grouped one, a DM's bubbles): a line of its own where that line would be.
    expect(workPlaceOf("comfortable", false)).toBe("line");
    expect(workPlaceOf("bubbles", false)).toBe("line");
    // Compact's name's line holds its words: after them and their cards.
    expect(workPlaceOf("compact", true)).toBe("after");
    expect(workPlaceOf("compact", false)).toBe("after");
  });
});

test("a message that asks for a secret shows its card alone, never its text", () => {
  const ask = {
    id: "s1",
    name: "DEPLOY_KEY",
    agentId: "a-ada",
    requestedForUserId: "u-ana",
    target: { kind: "env" },
    status: "pending",
    expiresAt: "2026-12-01T10:00:00Z",
  };
  expect(hidesBody(message({ id: "m1", body: "I need the deploy key", meta: { secretRequest: ask } }))).toBe(true);
  expect(hidesBody(message({ id: "m1", body: "I need the deploy key" }))).toBe(false);
});

test("no colored bar at a card's left edge: only a quote's curve to its face and a speech bubble's tail draw there", () => {
  const thick = files("apps/mobile/{src,app}/**/*.tsx").filter((path) => /borderLeftWidth: (?!1\b)\d/.test(read(path)));
  expect(thick).toEqual([
    "apps/mobile/src/features/chat/QuoteLine.tsx",
    "apps/mobile/src/features/dashboards/WidgetView.tsx",
  ]);
});
