import { describe, expect, test } from "bun:test";
import type { Artifact, LivePresent } from "@agenteschat/client";
import { agentWrites, stripFiles } from "../../src/features/drive/strip";

/** A file changed `minutes` ago (the higher, the older). */
const file = (id: string, minutes: number, version = 1): Artifact => ({
  id,
  kind: "document",
  title: id,
  version,
  channelId: null,
  threadId: null,
  createdBy: { type: "agent", id: "a1" },
  updatedBy: { type: "agent", id: "a1" },
  createdAt: new Date(2026, 9, 1).toISOString(),
  updatedAt: new Date(2026, 9, 17, 15, -minutes).toISOString(),
  canEdit: true,
  untrusted: false,
  audience: { kind: "workspace" },
});

/** The Drive's last files, the latest first: `a` a minute ago, `b` two… */
const last = (letters: string) => [...letters].map((id, i) => file(id, i + 1));
const nobody = () => false;
const ids = (files: readonly Artifact[]) => files.map((f) => f.id).join("");

describe("the Drive's strip", () => {
  test("the latest first, what an agent writes now before them, and first of all the file someone came to see", () => {
    const files = last("abcde");
    expect(ids(stripFiles({ files, writes: nobody, first: null, drawn: null }))).toBe("abcde");
    expect(ids(stripFiles({ files, writes: (id) => id === "d", first: null, drawn: null }))).toBe("dabce");
    expect(ids(stripFiles({ files, writes: (id) => id === "d", first: file("c", 3), drawn: null }))).toBe("cdabe");
    // An old file someone came for isn't among the last ones: it leads them, and the strip still ends at its most.
    const eight = last("abcdefgh");
    expect(ids(stripFiles({ files: eight, writes: nobody, first: file("z", 900), drawn: null }))).toBe("zabcdefg");
  });

  test("the file someone came to see stays first, at its latest version, also when the list doesn't hold it", () => {
    const newer = [file("c", 0, 2), ...last("ab")];
    expect(stripFiles({ files: newer, writes: nobody, first: file("c", 3), drawn: null })[0]?.version).toBe(2);
    const drawn = [file("z", 900), ...last("abcd")];
    expect(ids(stripFiles({ files: last("abcd"), writes: nobody, first: file("z", 900), drawn }))).toBe("zabcd");
  });

  test("a Drive with few files has no strip, unless someone came to see one of them", () => {
    expect(stripFiles({ files: last("abc"), writes: nobody, first: null, drawn: null })).toEqual([]);
    expect(ids(stripFiles({ files: last("abc"), writes: nobody, first: file("b", 2), drawn: null }))).toBe("bac");
  });

  test("under someone looking nothing trades places: the ones drawn stay, at their latest version", () => {
    const drawn = last("abcde");
    // `d` was just changed, and an agent began to write in `e`.
    const files = [file("d", 0, 2), ...last("abc"), file("e", 5)];
    const now = stripFiles({ files, writes: (id) => id === "e", first: null, drawn });
    expect(ids(now)).toBe("abcde");
    expect(now[3]?.version).toBe(2);
  });

  test("what is new stands after the ones drawn, while there is room", () => {
    const files = [file("n", 0), ...last("abcde")];
    expect(ids(stripFiles({ files, writes: nobody, first: null, drawn: last("abcde") }))).toBe("abcden");
    const eight = last("abcdefgh");
    const after = [file("n", 0), ...last("abcdefg")];
    // Full: the new one waits for the strip to be told afresh, and the oldest, only pushed out of the last ones, stays.
    expect(ids(stripFiles({ files: after, writes: nobody, first: null, drawn: eight }))).toBe("abcdefgh");
  });

  test("a file that is gone leaves, its room taken by the next one", () => {
    const drawn = last("abcdefgh");
    // `b` was deleted, so the server's last ones reach one further back.
    const files = [...last("abcdefgh").filter((f) => f.id !== "b"), file("i", 9)];
    expect(ids(stripFiles({ files, writes: nobody, first: null, drawn }))).toBe("acdefghi");
    // With fewer than a strip's worth in the whole Drive, whatever isn't there is gone.
    expect(ids(stripFiles({ files: last("abc"), writes: nobody, first: null, drawn: last("abcd") }))).toBe("abc");
  });

  test("a strip that wasn't there doesn't come in under someone who reads the list", () => {
    expect(stripFiles({ files: last("abcdef"), writes: nobody, first: null, drawn: [] })).toEqual([]);
  });

  test("only an agent that changes the file counts as writing", () => {
    const one = (kind: LivePresent["kind"], mode: LivePresent["mode"]) => [{ kind, id: "x", mode }] as LivePresent[];
    expect(agentWrites(one("agent", "editing"))).toBe(true);
    expect(agentWrites(one("agent", "viewing"))).toBe(false);
    expect(agentWrites(one("person", "editing"))).toBe(false);
    expect(agentWrites(undefined)).toBe(false);
  });
});
