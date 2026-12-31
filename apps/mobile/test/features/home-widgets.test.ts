import { describe, expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import type { HomeCard } from "../../src/features/home-widgets/card";
import {
  createHomeStore,
  keyOf,
  onWidgetError,
  openedChoice,
  readChoices,
  type WidgetScope,
} from "../../src/features/home-widgets/logic";
import { type PlaceReads, refreshHomeCards } from "../../src/features/home-widgets/refresh";

const here = { place: "https://space.example.com", userId: "reader", orgId: "studio" };
const workspace = { ...here, orgId: "another" };
const server = { place: "https://other.example.com", userId: "reader_there", orgId: "office" };
const someone = { ...here, userId: "someone_else" };
const one = { id: "tickets", dashboardId: "board", draft: false };
const two = { ...one, id: "sales" };
const ONE = keyOf(here, one.id);
const TWO = keyOf(here, two.id);
const make = (key: string): HomeCard => ({
  key,
  title: "Open tickets",
  value: "12",
  lines: [],
  status: "",
  stamp: "",
  light: "#222222",
  dark: "#fefefe",
});

/** A phone with the app open on `here`: what the app keeps, and the file the system draws from. */
function phone() {
  let picks = "";
  let json: string | null = null;
  let count = 0;
  let fail = false;
  const pins: string[] = [];
  let team: string | null = null;
  let told: string | null = null;
  const start = () =>
    createHomeStore({
      read: () => picks,
      save: (next) => {
        picks = next;
      },
      team: {
        read: () => told,
        save: (place) => {
          told = place;
        },
      },
      display: {
        read: () => json,
        replace: (next) => {
          if (fail) return false;
          count++;
          json = next;
          return true;
        },
        requestPin: (key) => {
          pins.push(key);
          return true;
        },
        team: (next) => {
          team = next;
          return true;
        },
      },
    });
  const store = start();
  store.activate(here);
  return {
    store,
    start,
    pins,
    cards: () => JSON.parse(json ?? "[]") as HomeCard[],
    /** Whose agents the widget reads while it has no card. */
    team: () => team && JSON.parse(team),
    writes: () => count,
    reject() {
      fail = true;
    },
    /** The system can't open the file for now. */
    shut: () => {
      json = null;
    },
  };
}

describe("a widget on the phone's Home Screen stays there", () => {
  test("whatever workspace, account or server the app is on, and through a launch that knows none yet", () => {
    for (const there of [workspace, server]) {
      const { store, cards, start } = phone();
      store.choose(here, one, make);
      store.activate(null);
      store.activate(there);
      expect(cards()).toEqual([make(ONE)]);
      // What was on its way for it still counts, and the other workspace's widget comes beside it.
      store.update(here, [{ key: ONE, dashboardId: "board", card: { ...make(ONE), value: "13" } }]);
      store.choose(there, two, make);
      const both = [make(keyOf(there, two.id)), { ...make(ONE), value: "13" }];
      expect(cards()).toEqual(both);
      const again = start();
      again.activate(null);
      again.activate(there);
      expect(cards()).toEqual(both);
      expect(again.choices()).toHaveLength(2);
    }
  });

  test("until its person signs out, or someone else signs in at their place", () => {
    const { store, cards } = phone();
    store.choose(here, one, make);
    store.activate(server);
    store.choose(server, two, make);
    store.signOut(here.place);
    expect(cards().map((c) => c.key)).toEqual([keyOf(server, two.id)]);
    store.activate(someone);
    store.choose(someone, one, make);
    store.activate(here);
    expect(cards().map((c) => c.key)).toEqual([keyOf(server, two.id)]);
    expect(store.choices()).toHaveLength(1);
  });

  test("its agents too: gone with their person's sign-out, never with another account's", () => {
    const { store, start, team } = phone();
    store.showTeam(`${here.place}#second`, { key: "ahw_two", language: "pt-BR" });
    const shown = { url: here.place, key: "ahw_two", language: "pt-BR" };
    expect(team()).toEqual(shown);
    // Also as the app opens where nobody is signed in, or on a server that has no such widget.
    for (const app of [store, start()]) {
      app.signOut(here.place);
      app.signOut(server.place);
      app.showTeam(server.place, null);
      expect(team()).toEqual(shown);
    }
    store.signOut(`${here.place}#second`);
    expect(team()).toBeNull();
    // A session that ended while the app was closed.
    store.showTeam(here.place, { key: "ahw_one", language: "en" });
    start().signOut(here.place);
    expect(team()).toBeNull();
  });

  test("and the same one chosen again shows where it was, for its own person only", () => {
    const { store, cards } = phone();
    const key = store.choose(here, one, make);
    expect(store.withdraw(workspace, String(key))).toBe(false);
    expect(store.withdraw(here, String(key))).toBe(true);
    expect(cards()).toBeEmpty();
    // A reading that was on its way brings nothing back.
    store.update(here, [{ key: ONE, dashboardId: "board", card: make(ONE) }]);
    expect(cards()).toBeEmpty();
    expect(store.choose(here, one, make)).toBe(key);
    const others = [keyOf(here, two.id), keyOf(workspace, one.id), keyOf(someone, one.id), keyOf(server, one.id)];
    expect(new Set([key, ...others]).size).toBe(5);
  });

  test("when its server answers at another port", () => {
    const { store, start, cards, team } = phone();
    store.choose(here, one, make);
    store.showTeam(here.place, { key: "ahw_one", language: "en" });
    store.moved(here.place, `${here.place}:8443`);
    store.activate({ ...here, place: `${here.place}:8443` });
    expect(cards()).toEqual([make(ONE)]);
    expect(store.choices()[0]?.place).toBe(`${here.place}:8443`);
    start().signOut(`${here.place}:8443`);
    expect([cards(), team()]).toEqual([[], null]);
  });

  test("and is drawn again as the app opens, in case the system drew it empty meanwhile", () => {
    const { store, start, writes, shut } = phone();
    store.choose(here, one, make);
    const before = writes();
    const opened = start();
    opened.activate(here);
    expect(writes()).toBe(before + 1);
    opened.activate(here);
    opened.update(here, [{ key: ONE, dashboardId: "board", card: make(ONE) }]);
    expect(writes()).toBe(before + 1);
    // A file that can't be read right after a restart is never taken for an empty one.
    shut();
    start().activate(here);
    expect(writes()).toBe(before + 1);
  });
});

describe("what a refusal does to a card", () => {
  test("only our server's own word takes it away", () => {
    const refused = (status: number, code: string, message = "") => onWidgetError(new ApiError(status, code, message));
    // No answer, or a page of whatever stands before the server while it restarts.
    expect(onWidgetError(new Error("offline"))).toBe("keep");
    for (const status of [403, 404, 502]) expect(refused(status, `http_${status}`)).toBe("keep");
    expect(refused(404, "not_found", "Route not found")).toBe("keep");
    expect(refused(503, "busy")).toBe("keep");
    // A workspace closed for now comes back with its widgets.
    expect(refused(403, "org.suspended")).toBe("hide");
    expect(refused(401, "unauthorized")).toBe("signed-out");
    expect(refused(404, "widget.not_found")).toBe("forget");
    expect(refused(403, "forbidden")).toBe("forget");
  });

  test("a session that ended hides every card of its account at once, and no other's", () => {
    const { store, cards } = phone();
    store.choose(here, one, make);
    store.choose(here, two, make);
    store.activate(server);
    store.choose(server, one, make);
    store.update(here, [
      { key: ONE, action: "signed-out" },
      { key: TWO, dashboardId: two.dashboardId, card: make(TWO) },
    ]);
    expect(cards().map((c) => c.key)).toEqual([keyOf(server, one.id)]);
    // Read again with the session back, it shows again.
    expect(store.choices()).toHaveLength(3);
    store.update(here, [{ key: ONE, dashboardId: one.dashboardId, card: make(ONE) }]);
    expect(cards()).toHaveLength(2);
  });
});

describe("reading the cards again without the app's screens", () => {
  const signedIn = (scope: WidgetScope, over: Partial<PlaceReads> = {}): PlaceReads => ({
    me: async () => ({
      user: { id: scope.userId },
      organizations: [{ id: "studio" }, { id: "another" }, { id: "office" }],
    }),
    widget: async (_orgId, id) => ({
      ...one,
      id,
      kind: "kpi",
      title: "Updated",
      spec: { kind: "kpi", value: 4210 },
      status: "ok",
      wait: null,
      refreshedAt: "2026-05-06T08:00:00Z",
    }),
    ...over,
  });
  const reads = (places: Record<string, PlaceReads>) => ({
    at: (place: string) => {
      const found = places[place];
      if (!found) throw new Error(`nobody signed in at ${place}`);
      return found;
    },
    language: "pt-BR",
    say: (key: string) => key,
  });
  const refused = (code: string, status: number) => async () => {
    throw new ApiError(status, code, "");
  };

  test("every workspace, account and server is read with its own session, and keeps the agent's colours", async () => {
    const { store, cards, start } = phone();
    store.choose(here, one, make);
    store.activate(workspace);
    store.choose(workspace, one, make);
    store.activate(server);
    store.choose(server, two, make);
    const asked: string[] = [];
    const at = (scope: WidgetScope) =>
      signedIn(scope, {
        widget: (orgId, id) => {
          asked.push(`${scope.place}/${orgId}/${id}`);
          return signedIn(scope).widget(orgId, id);
        },
      });
    await refreshHomeCards(start(), reads({ [here.place]: at(here), [server.place]: at(server) }));
    expect(asked.sort()).toEqual([
      "https://other.example.com/office/sales",
      "https://space.example.com/another/tickets",
      "https://space.example.com/studio/tickets",
    ]);
    expect(cards()).toHaveLength(3);
    for (const card of cards()) expect(card).toMatchObject({ title: "Updated", value: "4.210", dark: "#fefefe" });
  });

  test("the workspace on screen can be left out: its own reads keep it", async () => {
    const { store, cards } = phone();
    store.choose(here, one, make);
    store.activate(server);
    store.choose(server, one, make);
    await refreshHomeCards(store, reads({ [here.place]: signedIn(here) }), (c) => c.place !== server.place);
    expect(cards().map((c) => c.title)).toEqual(["Open tickets", "Updated"]);
  });

  test("no answer keeps the last reading; a session or a workspace closed for now hides its own, until it opens", async () => {
    const { store, cards, start } = phone();
    store.choose(here, one, make);
    store.activate(server);
    store.choose(server, two, make);
    const all = cards();
    const offline = signedIn(server, {
      me: async () => {
        throw new Error("fetch failed");
      },
    });
    const both = (first: PlaceReads) => reads({ [here.place]: first, [server.place]: offline });
    const [there] = all;
    await refreshHomeCards(start(), both(offline));
    expect(cards()).toEqual(all);
    const closed: Partial<PlaceReads>[] = [
      { me: async () => null },
      { me: async () => ({ user: { id: "someone_else" }, organizations: [{ id: "studio" }] }) },
      { me: async () => ({ user: { id: here.userId, deletion: { dueAt: null } }, organizations: [{ id: "studio" }] }) },
      { me: async () => ({ user: { id: here.userId }, organizations: [{ id: "another" }] }) },
      {
        me: async () => ({
          user: { id: here.userId },
          organizations: [{ id: "studio", standing: { state: "suspended" } }],
        }),
      },
      { widget: refused("unauthorized", 401) },
    ];
    for (const over of closed) {
      await refreshHomeCards(start(), both(signedIn(here)));
      expect(cards()).toHaveLength(2);
      let details = 0;
      const asked = async () => {
        details++;
        throw new Error("read all the same");
      };
      const wake = start();
      await refreshHomeCards(wake, both(signedIn(here, { widget: asked, ...over })));
      expect(details).toBe(0);
      expect(cards()).toEqual(there ? [there] : []);
      expect(wake.choices()).toHaveLength(2);
    }
  });

  test("access lost to one widget takes that one alone", async () => {
    const { store, cards } = phone();
    store.choose(here, one, make);
    store.choose(here, two, make);
    const gone = signedIn(here, {
      widget: async (orgId, id) =>
        id === one.id ? refused("widget.not_found", 404)() : signedIn(here).widget(orgId, id),
    });
    await refreshHomeCards(store, reads({ [here.place]: gone }));
    expect(cards()).toMatchObject([{ key: TWO, title: "Updated" }]);
    expect(store.choices().map((c) => c.widgetId)).toEqual([two.id]);
  });

  test("a newer reading of a card, or its withdrawal, wins over a slower one", async () => {
    const { store, cards, start } = phone();
    store.choose(here, one, make);
    store.choose(here, two, make);
    const wake = start();
    const meanwhile = (what: () => void) =>
      reads({
        [here.place]: signedIn(here, {
          widget: (orgId, id) => {
            if (id === one.id) what();
            return signedIn(here).widget(orgId, id);
          },
        }),
      });
    const fresh = { ...make(ONE), value: "999" };
    await refreshHomeCards(
      wake,
      meanwhile(() => wake.update(here, [{ key: ONE, dashboardId: "board", card: fresh }])),
    );
    expect(cards()).toMatchObject([{ title: "Updated" }, { value: "999" }]);
    wake.activate(here);
    await refreshHomeCards(
      wake,
      meanwhile(() => wake.withdraw(here, ONE)),
    );
    expect(cards().map((c) => c.key)).toEqual([TWO]);
    expect(start().choices()).toHaveLength(1);
  });

  test("with nothing on the Home Screen, no server is asked", async () => {
    await refreshHomeCards(phone().store, reads({}));
  });
});

describe("pressing a card", () => {
  test("opens its own choice, whichever workspace the app is on, never one of another person at that place", () => {
    const { store } = phone();
    store.choose(here, one, make);
    store.activate(server);
    expect(openedChoice(store.choices(), here, ONE)).toMatchObject({ ...here, widgetId: one.id });
    expect(openedChoice(store.choices(), server, ONE)).toMatchObject({ ...here, widgetId: one.id });
    expect(openedChoice(store.choices(), someone, ONE)).toBeNull();
    expect(openedChoice(store.choices(), here, TWO)).toBeNull();
    expect(openedChoice(store.choices(), here, "../other")).toBeNull();
  });

  test("its button opens only its own safe address", () => {
    const { store } = phone();
    const plan = (key: string): HomeCard => ({
      ...make(key),
      button: { label: "Open the plan", url: "https://example.com/plan" },
    });
    store.choose(here, one, plan);
    expect(store.pressedAddress(ONE)).toBe("https://example.com/plan");
    expect(store.pressedAddress("../other")).toBeNull();
    // Any other button opens the widget in the app, where a change counts.
    store.choose(here, two, (key) => ({ ...make(key), button: { label: "Ask Ada" } }));
    expect(store.pressedAddress(TWO)).toBeNull();
    // A card file from elsewhere still opens no address the app wouldn't.
    const bad = { ...make(ONE), button: { label: "Run", url: "javascript:alert(1)" } };
    store.update(here, [{ key: ONE, dashboardId: "board", card: bad }]);
    expect(store.pressedAddress(ONE)).toBeNull();
  });
});

describe("choosing a widget on this phone", () => {
  test("the latest choice comes first, a move of its board is followed, and the system pins the one asked for", () => {
    const { store, cards, start, pins } = phone();
    store.choose(here, one, make);
    store.choose(here, two, make);
    store.choose(here, one, make);
    expect(cards().map((c) => c.key)).toEqual([ONE, TWO]);
    const reopened = start();
    reopened.activate(here);
    expect(reopened.requestPin(TWO)).toBe(true);
    expect(pins).toEqual([TWO]);
    reopened.update(here, [{ key: ONE, dashboardId: "new", card: { ...make(ONE), title: "New title" } }]);
    expect(cards()[0]?.title).toBe("New title");
    expect(start().choices()[0]?.dashboardId).toBe("new");
  });

  test("the portrait survives another card’s update and is cleared on sign-out", () => {
    const { store, cards } = phone();
    const picked = store.choose(here, one, (key) => ({ ...make(key), layout: "agent", portrait: "face" }));
    store.choose(here, two, make);
    expect(cards().find((card) => card.key === picked)?.portrait).toBe("face");
    store.signOut(here.place);
    expect(cards()).toEqual([]);
  });

  test("only in the workspace on screen", () => {
    const { store, cards } = phone();
    store.activate(workspace);
    expect(store.choose(here, one, make)).toBeNull();
    expect(cards()).toBeEmpty();
  });

  test("a rejected write leaves the setting available for retry, but never blocks a sign-out", () => {
    const { store, reject } = phone();
    store.choose(here, one, make);
    reject();
    expect(store.withdraw(here, ONE)).toBe(false);
    expect(store.choices()).toHaveLength(1);
    expect(store.choose(here, two, make)).toBeNull();
    expect(store.choices()).toHaveLength(1);
    store.signOut(here.place);
    expect(store.choices()).toBeEmpty();
  });

  test("invalid, draft or unsaved choices do not reach the gallery", () => {
    const { store, cards, reject } = phone();
    expect(readChoices("broken")).toEqual([]);
    expect(readChoices(JSON.stringify([1, null, { ...here, key: "one", widgetId: "../" }]))).toEqual([]);
    expect(store.choose(here, { ...one, draft: true }, make)).toBeNull();
    reject();
    expect(store.choose(here, one, make)).toBeNull();
    expect(store.choices()).toEqual([]);
    expect(cards()).toBeEmpty();
  });
});
