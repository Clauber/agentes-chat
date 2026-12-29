import { describe, expect, test } from "bun:test";
import { type Message, withoutMessage } from "@agenteschat/client";
import {
  aroundLanded,
  latestKept,
  latestOnly,
  latestReplaced,
  latestStartOf,
  mergeTimeline,
  NO_OLDER,
  newerLanded,
  type Older,
  olderBefore,
  olderChanged,
  olderLanded,
  olderReread,
  olderView,
  olderWithout,
} from "../../src/features/chat/logic";

/** `MESSAGES_PAGE` and the seek's page (`SEEK_PAGE`). */
const PAGE = 100;
const AROUND = 200;

const far = (i: number) =>
  ({
    id: `far-${i}`,
    channelId: "c1",
    threadId: null,
    author: { type: "person", id: "u1" },
    body: `message ${i}`,
    mentionedAgentIds: [],
    agentRunId: null,
    createdAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
  }) as Message;

/** The server's conversation, far-0 onward, and its reads as `api.chat.messages` answers them. */
class Server {
  all: Message[];
  constructor(count: number) {
    this.all = Array.from({ length: count }, (_, i) => far(i));
  }
  add(count: number) {
    const added = Array.from({ length: count }, (_, i) => far(this.all.length + i));
    this.all.push(...added);
    return added;
  }
  latest = () => this.all.slice(-PAGE);
  copy = (from: number, to: number) => this.all.slice(from, to + 1);
  before(at: string) {
    const end = this.all.findIndex((m) => m.createdAt >= at);
    const i = end < 0 ? this.all.length : end;
    return this.all.slice(Math.max(0, i - PAGE), i);
  }
  after(at: string) {
    const i = this.all.findIndex((m) => m.createdAt > at);
    return i < 0 ? [] : this.all.slice(i, i + PAGE);
  }
  around(id: string) {
    const start = Math.max(0, this.all.findIndex((m) => m.id === id) - AROUND / 2);
    return this.all.slice(start, start + AROUND);
  }
}

/**
 * One conversation as `useChatData` and the seek of `useConversationActions` run it: the rows besides the latest page
 * (`Older`), the latest page (`top.data`, `refreshing` while it is read again, each new one passed through
 * `latestReplaced`), and each read landing later with what the render that asked for it held.
 */
class Conversation {
  older: Older = NO_OLDER;
  landed: string[] = [];
  missing: string[] = [];
  private seek: string | null = null;
  private around: { id: string; done: boolean } | null = null;
  private aroundRead: (() => void) | null = null;
  /** The messages deleted here (`leftPlace`), and whether the latest page was ever a whole one. */
  private left = new Set<string>();
  private full = false;

  constructor(
    private server: Server,
    public top: Message[] | undefined,
    public refreshing = false,
  ) {
    this.render();
  }

  private view = () => olderView(this.older, latestStartOf(this.top), (id) => this.left.has(id));
  get gap() {
    return this.view().gap;
  }
  list() {
    const { gap, above } = this.view();
    return mergeTimeline(gap ? above : [...above, ...(this.top ?? [])], []);
  }
  /** `before`: where `fetchOlder` reads from; none is `atStart`. */
  private before = () => olderBefore(this.older, this.view().above, this.top, this.full);
  get atStart() {
    return this.before() === undefined;
  }
  private setTop(top: Message[]) {
    this.older = latestReplaced(this.older, this.top, top);
    this.top = top;
  }

  /** Opened at a message (`?m=`, a pin, a quote). */
  open(id: string) {
    this.seek = id;
    this.render();
  }
  /** The page around it comes back. */
  aroundLands() {
    this.aroundRead?.();
    this.aroundRead = null;
    this.render();
  }
  /** The latest page starts being read again (a saved copy shows, a whole read after a while). */
  refetch() {
    this.refreshing = true;
    this.render();
  }
  /** It comes back. */
  latestLands() {
    this.setTop(this.server.latest());
    this.refreshing = false;
    this.render();
  }
  /** Live messages, added to the latest page. */
  live(messages: Message[]) {
    this.setTop(mergeTimeline([...(this.top ?? []), ...messages], []));
    this.render();
  }

  /** A message is deleted, on the server and in the lists here (`replied`: its place stays), then brought back. */
  delete(id: string, replied = false) {
    const { gap } = this;
    const was = this.server.all.find((m) => m.id === id) as Message;
    const tombstone = replied ? { ...was, body: "", deleted: true as const } : undefined;
    const gone = { messageId: id, ...(tombstone ? { tombstone } : {}) };
    this.left.add(id);
    this.server.all = this.server.all.flatMap((m) => (m.id === id ? (tombstone ?? []) : m));
    if (this.top) this.setTop(withoutMessage(this.top, gone));
    this.older = olderWithout(this.older, gone, gap);
    this.render();
  }
  restore(id: string) {
    this.left.delete(id);
    this.server.all = mergeTimeline([...this.server.all, far(Number(id.slice(4)))], []);
    this.older = olderChanged(this.older, far(Number(id.slice(4))), this.gap);
    this.render();
  }

  /** `fetchOlder`: the read it asks for, to land when the test says; null when it asks for none. */
  scrollUp(): (() => void) | null {
    const before = this.before();
    if (before === undefined || !this.top) return null;
    const page = this.server.before(before);
    const ask = { epoch: this.older.epoch, latest: this.top };
    return () => {
      this.older = olderLanded(this.older, page, ask, page.length < PAGE);
      this.render();
    };
  }
  /** `loadNewer` (only while apart). */
  scrollDown(): (() => void) | null {
    const newest = this.older.rows.at(-1);
    if (!this.gap || !newest) return null;
    const page = this.server.after(newest.createdAt);
    const ask = { epoch: this.older.epoch, latest: this.top };
    return () => {
      this.older = newerLanded(this.older, page, ask);
      this.render();
    };
  }
  /** `toEnd` (the round button). */
  roundButton() {
    if (this.gap) this.older = latestOnly(this.older);
    this.render();
  }

  /** What runs after each render: the seek. */
  private render() {
    this.full ||= (this.top?.length ?? 0) >= PAGE;
    this.seekStep();
  }
  private seekStep() {
    const seek = this.seek;
    if (!seek || !this.top) return;
    if (this.list().some((m) => m.id === seek)) {
      this.seek = null;
      if (this.refreshing) this.older = latestKept(this.older, this.top);
      this.landed.push(seek);
      return;
    }
    if (this.around?.id === seek) {
      if (this.around.done && !this.refreshing) {
        this.seek = null;
        this.missing.push(seek);
      }
      return;
    }
    this.around = { id: seek, done: false };
    const page = this.server.around(seek);
    const latest = this.top;
    this.aroundRead = () => {
      this.older = aroundLanded(this.older, page, latest);
      this.around = { id: seek, done: true };
    };
  }
}

const num = (m: Message) => Number(m.id.slice("far-".length));
/** The list as "far-a..far-b", or every run of it when it has a hole. */
const span = (c: Conversation) => {
  const runs: string[] = [];
  let first: number | null = null;
  let prev: number | null = null;
  for (const n of c.list().map(num)) {
    if (prev !== null && n !== prev + 1) runs.push(`far-${first}..far-${prev}`);
    if (prev === null || n !== prev + 1) first = n;
    prev = n;
  }
  if (prev !== null) runs.push(`far-${first}..far-${prev}`);
  return runs.join(" | ");
};
const land = (read: (() => void) | null) => {
  expect(read).not.toBeNull();
  read?.();
};

describe("going to a message while an old saved copy shows and is read again", () => {
  test("the copy holds it: it lands, and stays apart when the server's page starts after it", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.copy(200, 249), true);
    c.open("far-230");
    expect(c.landed).toEqual(["far-230"]);
    c.latestLands();
    expect(span(c)).toBe("far-200..far-249");
    expect(c.gap).toBe(true);
    land(c.scrollDown());
    expect(span(c)).toBe("far-200..far-399");
    expect(c.gap).toBe(false);
  });

  for (const order of ["page around it first", "server's page first"]) {
    test(`it is just before the copy (${order}): the page around it is kept whole, no hole`, () => {
      const server = new Server(400);
      const c = new Conversation(server, server.copy(200, 249), true);
      c.open("far-180");
      if (order === "page around it first") {
        c.aroundLands();
        expect(span(c)).toBe("far-80..far-249");
        c.latestLands();
      } else {
        c.latestLands();
        c.aroundLands();
      }
      expect(c.landed).toEqual(["far-180"]);
      expect(span(c)).toBe("far-80..far-279");
      expect(c.gap).toBe(true);
      land(c.scrollDown());
      expect(span(c)).toBe("far-80..far-399");
      expect(c.gap).toBe(false);
    });

    test(`it is just past the copy's end (${order}): it lands once the server's page is in`, () => {
      const server = new Server(400);
      const c = new Conversation(server, server.copy(200, 249), true);
      c.open("far-260");
      if (order === "page around it first") {
        c.aroundLands();
        expect(c.landed).toEqual([]);
        c.latestLands();
      } else {
        c.latestLands();
        c.aroundLands();
      }
      expect(c.missing).toEqual([]);
      expect(c.landed).toEqual(["far-260"]);
      expect(span(c)).toBe("far-160..far-399");
      expect(c.gap).toBe(false);
    });
  }

  test("a fresh copy that holds it: it lands and the server's page joins it", () => {
    const server = new Server(300);
    const c = new Conversation(server, server.copy(250, 299), true);
    server.add(10);
    c.open("far-280");
    c.latestLands();
    expect(c.landed).toEqual(["far-280"]);
    expect(span(c)).toBe("far-210..far-309");
    expect(c.gap).toBe(false);
  });

  for (const order of ["page around it first", "server's page first"]) {
    test(`one of the newest, more than a page past an old page (${order}): the old page doesn't join, no hole`, () => {
      const server = new Server(400);
      const c = new Conversation(server, server.copy(300, 399), true);
      server.add(150);
      c.open("far-549");
      if (order === "page around it first") {
        c.aroundLands();
        c.latestLands();
      } else {
        c.latestLands();
        expect(span(c)).toBe("far-450..far-549");
        c.aroundLands();
      }
      expect(c.landed).toEqual(["far-549"]);
      expect(span(c)).toBe("far-449..far-549");
      expect(c.gap).toBe(false);
    });
  }
});

describe("older pages when the latest page is read whole again", () => {
  test("it starts later than the one they were read under: the messages between stay, no hole", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.latest());
    land(c.scrollUp());
    expect(span(c)).toBe("far-200..far-399");
    c.live(server.add(10));
    server.add(20);
    c.refetch();
    c.latestLands();
    expect(span(c)).toBe("far-200..far-429");
    expect(c.gap).toBe(false);
  });

  test("it starts after everything they hold (150 came meanwhile): apart, and scrolling down joins it", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.latest());
    land(c.scrollUp());
    server.add(150);
    c.refetch();
    c.latestLands();
    expect(span(c)).toBe("far-200..far-399");
    expect(c.gap).toBe(true);
    land(c.scrollDown());
    expect(span(c)).toBe("far-200..far-549");
    expect(c.gap).toBe(false);
  });

  test("more than a page came while shown (a long message reads it whole): one list to the newest, each time", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.latest());
    land(c.scrollUp());
    c.live(server.add(120));
    c.refetch();
    c.latestLands();
    expect(span(c)).toBe("far-200..far-519");
    expect(c.gap).toBe(false);
    c.live(server.add(60));
    c.refetch();
    c.latestLands();
    expect(span(c)).toBe("far-200..far-579");
    expect(c.gap).toBe(false);
  });

  test("the page around a message on its way while it is read whole from later on: they join, no hole", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.latest());
    c.open("far-250");
    c.live(server.add(60));
    c.refetch();
    c.latestLands();
    c.aroundLands();
    expect(c.landed).toEqual(["far-250"]);
    expect(span(c)).toBe("far-150..far-459");
    expect(c.gap).toBe(false);
  });

  test("an older page on its way while it is read whole from later on: they join, no hole", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.latest());
    const read = c.scrollUp();
    server.add(30);
    c.refetch();
    c.latestLands();
    land(read);
    expect(span(c)).toBe("far-200..far-429");
    expect(c.gap).toBe(false);
  });

  test("a newer page on its way while it is read whole from later on: they join, no hole", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.latest());
    c.open("far-150");
    c.aroundLands();
    const read = c.scrollDown();
    server.add(60);
    c.refetch();
    c.latestLands();
    expect(span(c)).toBe("far-50..far-249");
    land(read);
    expect(span(c)).toBe("far-50..far-459");
    expect(c.gap).toBe(false);
  });
});

describe("a page on its way when the rows it was asked for are replaced", () => {
  for (const kind of ["an older", "a newer"]) {
    test(`${kind} page landing after the round button: dropped, the latest page alone, no hole`, () => {
      const server = new Server(600);
      const c = new Conversation(server, server.latest());
      c.open("far-150");
      c.aroundLands();
      expect(span(c)).toBe("far-50..far-249");
      expect(c.gap).toBe(true);
      const read = kind === "an older" ? c.scrollUp() : c.scrollDown();
      c.roundButton();
      expect(span(c)).toBe("far-500..far-599");
      land(read);
      expect(span(c)).toBe("far-500..far-599");
      expect(c.gap).toBe(false);
    });
  }

  test("an older page landing after the page around a message far back: dropped, no hole", () => {
    const server = new Server(1000);
    const c = new Conversation(server, server.latest());
    const read = c.scrollUp();
    c.open("far-30");
    c.aroundLands();
    expect(span(c)).toBe("far-0..far-199");
    land(read);
    expect(span(c)).toBe("far-0..far-199");
    expect(c.gap).toBe(true);
  });
});

describe("the conversation's start", () => {
  test("under the page around a message, the copy's short page is not the start", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.copy(350, 399), true);
    c.open("far-250");
    c.aroundLands();
    expect(c.landed).toEqual(["far-250"]);
    expect(c.gap).toBe(true);
    expect(c.atStart).toBe(false);
    land(c.scrollUp());
    expect(span(c)).toBe("far-50..far-349");
    c.latestLands();
    expect(span(c)).toBe("far-50..far-399");
    land(c.scrollUp());
    expect(span(c)).toBe("far-0..far-399");
    expect(c.atStart).toBe(true);
  });

  test("a saved copy's short page is never taken for the start: a scroll up waits for the server's page", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.copy(350, 399), true);
    expect(c.scrollUp()).toBeNull();
    c.latestLands();
    expect(c.atStart).toBe(false);
    land(c.scrollUp());
    expect(span(c)).toBe("far-200..far-399");
  });

  test("opened at the end, up to the first message: one list, then nothing more to read", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.latest());
    for (let i = 0; i < 3; i++) land(c.scrollUp());
    expect(span(c)).toBe("far-0..far-399");
    land(c.scrollUp());
    expect(c.atStart).toBe(true);
    expect(c.scrollUp()).toBeNull();
  });

  test("the page around a message that meets the latest page: one list", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.latest());
    c.open("far-280");
    c.aroundLands();
    expect(c.landed).toEqual(["far-280"]);
    expect(span(c)).toBe("far-180..far-399");
    expect(c.gap).toBe(false);
  });
});

describe("a message deleted in front of the person", () => {
  test("a page a row shorter still reads on above it", () => {
    const c = new Conversation(new Server(150), undefined);
    c.refetch();
    c.latestLands();
    c.delete("far-120");
    expect(c.atStart).toBe(false);
    land(c.scrollUp());
    expect(span(c)).toBe("far-0..far-119 | far-121..far-149");
    // All there is, a short page has nothing above it.
    expect(new Conversation(new Server(40), new Server(40).latest()).atStart).toBe(true);
  });

  test("the latest page's first: the pages above it stay joined, without it", () => {
    const server = new Server(300);
    const c = new Conversation(server, server.latest());
    land(c.scrollUp());
    c.delete("far-200");
    expect(span(c)).toBe("far-100..far-199 | far-201..far-299");
    expect(c.gap).toBe(false);
    c.restore("far-200");
    expect(span(c)).toBe("far-100..far-299");
  });

  test("one in an older page leaves it, and comes back where it was", () => {
    const server = new Server(300);
    const c = new Conversation(server, server.latest());
    land(c.scrollUp());
    c.delete("far-150");
    expect(span(c)).toBe("far-100..far-149 | far-151..far-299");
    c.restore("far-150");
    expect(span(c)).toBe("far-100..far-299");
  });

  test("a page asked for before that doesn't bring it back", () => {
    const server = new Server(300);
    const c = new Conversation(server, server.latest());
    const page = c.scrollUp();
    c.delete("far-150");
    c.delete("far-200");
    land(page);
    expect(span(c)).toBe("far-100..far-149 | far-151..far-199 | far-201..far-299");
    expect(c.gap).toBe(false);
  });

  test("with replies, its place stays, with no words", () => {
    const server = new Server(300);
    const c = new Conversation(server, server.latest());
    land(c.scrollUp());
    c.delete("far-150", true);
    expect(span(c)).toBe("far-100..far-299");
    expect(c.list().find((m) => m.id === "far-150")).toMatchObject({ deleted: true, body: "" });
  });

  test("a changed message says its new words, and one the rows don't reach isn't put above them", () => {
    const server = new Server(400);
    const c = new Conversation(server, server.latest());
    land(c.scrollUp());
    const edited = { ...far(250), body: "changed", editedAt: "2026-02-01T00:00:00.000Z" };
    expect(olderChanged(c.older, edited, false).rows.find((m) => m.id === "far-250")?.body).toBe("changed");
    expect(olderChanged(c.older, far(20), false)).toBe(c.older);
    // The late answer to an edit doesn't bring back what was deleted since.
    const { older } = c;
    const without = olderWithout(older, { messageId: "far-250" }, false);
    expect(olderChanged(without, edited, false, false)).toBe(without);
  });

  test("read again after a time with no connection, what came live meanwhile stays over the read", () => {
    const server = new Server(300);
    const c = new Conversation(server, server.latest());
    land(c.scrollUp());
    const asked = [...c.older.rows, ...server.latest()];
    const edit = (i: number, body: string) => ({ ...far(i), body, editedAt: `2026-02-01T00:00:0${body.length}.000Z` });
    // Deleted, edited and brought back while away; then, the read on its way, one more edit and one more delete.
    const read = server
      .copy(100, 299)
      .filter((m) => m.id !== "far-150")
      .map((m) => (m.id === "far-120" ? edit(120, "away") : m.id === "far-130" ? edit(130, "away") : m));
    const live = olderWithout(olderChanged(c.older, edit(130, "live since"), false), { messageId: "far-140" }, false);
    const held = olderWithout(live, { messageId: "far-160" }, false);
    const said = olderReread(held, {
      epoch: c.older.epoch,
      asked: asked.filter((m) => m.id !== "far-160"),
      read,
    }).rows;
    const body = (i: number) => said.find((m) => m.id === `far-${i}`)?.body;
    expect([120, 130, 140, 150, 160].map(body)).toEqual(["away", "live since", undefined, undefined, "message 160"]);
    expect(said).toHaveLength(c.older.rows.length - 2);
    expect(said.map((m) => m.createdAt)).toEqual(said.map((m) => m.createdAt).sort());
    expect(olderReread(held, { epoch: c.older.epoch + 1, asked, read })).toBe(held);
  });
});
