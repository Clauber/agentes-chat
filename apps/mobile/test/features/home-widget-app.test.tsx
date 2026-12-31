import { beforeEach, expect, mock, test } from "bun:test";
import { Fragment, type ReactNode } from "react";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { goTo } from "../native";
import { ORG_ID, on, phone, press, Stacked, seedState, settle, show, type, until } from "../render";

const { ApiError, dropWidget, NetworkError } = await import("@agenteschat/client");
const { createHomeStore } = await import("../../src/features/home-widgets/logic");
let picks = "";
let file = "[]";
let team: string | null = null;
let told: string | null = null;
const homeWidgets = createHomeStore({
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
    read: () => file,
    replace: (next) => {
      file = next;
      return true;
    },
    team: (next) => {
      team = next;
      return true;
    },
  },
});
mock.module("../../src/features/home-widgets/store", () => ({ homeWidgets }));

const { markLaunched, markShown } = await import("../../src/features/launch/launched");
const { HomeWidgetWork } = await import("../../src/features/home-widgets/HomeWidgetWork");
const { NewIssueForm } = await import("../../src/features/issues/NewIssueForm");
const { markSignedIn, orgValueName, placeKey, setServer, usePlace } = await import("../../src/lib/server");
const { writeValue } = await import("../../src/lib/storage");
const { useOrgGate } = await import("../../src/providers/org");
const { router } = await import("../../src/ui/navigation");
const { default: Pressed } = await import("../../app/(app)/(main)/home-widget/[key]");
const { default: LinkScreen } = await import("../../app/(app)/(main)/link");

const OTHER = "org-other";
const HERE = placeKey();
const SERVER = "https://chat.example.com";
const userId = seedState().me?.user.id ?? "";

/** A widget of this person's on the phone's Home Screen; its key. */
function placed(place: string, orgId: string, id: string) {
  const scope = { place, userId, orgId };
  homeWidgets.activate(scope);
  const card = {
    title: "Open tickets",
    value: "12",
    lines: [],
    status: "",
    stamp: "",
    light: "#222222",
    dark: "#fefefe",
  };
  return homeWidgets.choose(scope, { id, dashboardId: "board", draft: false }, (key) => ({ ...card, key }));
}
markSignedIn(SERVER);
const own = placed(HERE, ORG_ID, "tickets");
const another = placed(HERE, OTHER, "sales");
const far = placed(SERVER, OTHER, "visits");

// The app is open, its screens drawn: anew where another server or account comes on.
markShown();
beforeEach(() => writeValue(orgValueName(HERE), ORG_ID));
const App = ({ children }: { children: ReactNode }) => <Fragment key={usePlace()}>{children}</Fragment>;
const Where = () => <output>{useOrgGate().state?.org?.name}</output>;
async function open(key = async () => "ahw_session.proof") {
  const state = seedState();
  const [org] = state.me?.organizations ?? [];
  if (org) state.me?.organizations.push({ ...org, id: OTHER, name: "Globex" });
  const screens = {
    "/home-widget/[key]": Pressed,
    "/link": LinkScreen,
    "/issues/new": NewIssueForm,
    "/widget/[id]": () => <p>A widget</p>,
    "/dashboards": () => <p>Dashboards</p>,
  };
  return show(
    <App>
      <HomeWidgetWork />
      <Where />
      <Stacked first={<p>Chats</p>} screens={screens} />
    </App>,
    {
      state,
      server: (api) => {
        // What the widgets say isn't asked here: no answer comes.
        api.dashboards.widget = () => new Promise(() => {});
        api.push.homeWidgetKey = key;
      },
    },
  );
}
const go = async (href: string) => {
  await act(async () => router.push(href as never));
  await settle(8);
};
/** The workspace on screen, and the widgets opened. */
const at = () => [
  on().getByRole("status", { hidden: true }).textContent,
  phone.opened.map(String).filter((to) => to.startsWith("/widget/") || to === "/dashboards"),
];

test("a widget pressed on the Home Screen opens in its own workspace", async () => {
  await open();
  await go(`/home-widget/${own}`);
  expect(at()).toEqual(["Acme", ["/widget/tickets"]]);
  await go(`/home-widget/${another}`);
  expect(at()).toEqual(["Globex", ["/widget/tickets", "/widget/sales"]]);
  // A placement left behind, whose widget was withdrawn.
  await go("/home-widget/gone");
  expect(at()).toEqual(["Globex", ["/widget/tickets", "/widget/sales", "/dashboards"]]);
});

test("one of another server opens there, once what isn't saved here was asked about", async () => {
  await open();
  await go("/issues/new");
  await type("Title", "Ship it");
  await go(`/home-widget/${far}`);
  await press("Cancel");
  await act(() => new Promise((r) => setTimeout(r, 500)));
  expect(placeKey()).toBe(HERE);
  await go(`/home-widget/${far}?again=1`);
  await press("Discard");
  await until(() => expect(at()).toEqual(["Globex", ["/widget/visits"]]));
  expect(placeKey()).toBe(SERVER);
  // Opened once: the app starting there again stays on its own first screen.
  await open();
  expect(at()).toEqual(["Globex", []]);
  await act(() => setServer(HERE));
});

/** The server every widget is asked of again, at whichever place: `gone` are the ones it no longer has. */
async function serving(gone: string[], check: () => Promise<void>) {
  const { fetch } = globalThis;
  globalThis.fetch = Object.assign(
    async (input: unknown) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
      const id = path.split("/").at(-1) ?? "";
      if (id === "me") return Response.json({ user: { id: userId }, organizations: [{ id: ORG_ID }, { id: OTHER }] });
      if (gone.includes(id)) return Response.json({ error: { code: "widget.not_found" } }, { status: 404 });
      const spec = { kind: "kpi", value: 7 };
      return Response.json({ id, dashboardId: "board", kind: "kpi", title: `New ${id}`, spec, status: "ok" });
    },
    { preconnect: () => {} },
  );
  try {
    await check();
  } finally {
    globalThis.fetch = fetch;
  }
}
const titles = () => (JSON.parse(file) as { title: string }[]).map((card) => card.title);

test("coming back to the app reads again the widgets of the workspaces and servers it isn't on", async () => {
  await serving([], async () => {
    markLaunched();
    await open();
    await act(async () => goTo({ app: "background" }));
    await act(async () => goTo({ app: "active" }));
    await until(() => expect(titles()).toEqual(["New visits", "New sales", "Open tickets"]));
  });
});

test("a widget taken off its board leaves the Home Screen, and none leaves as the app forgets what it had read", async () => {
  const gone: string[] = [];
  await serving(gone, async () => {
    const { client } = await open();
    await act(async () => client.clear());
    await until(() => expect(titles()).toContain("New tickets"));
    gone.push("tickets");
    await open().then(({ client }) => act(async () => dropWidget(client, ORG_ID, "tickets")));
    await until(() => expect(titles()).not.toContain("New tickets"));
    expect(homeWidgets.choices().map((choice) => choice.widgetId)).toEqual(["visits", "sales"]);
  });
});

test("the key to the person's agents is asked again after no answer, and goes where the server has none", async () => {
  markLaunched();
  team = null;
  let offline = true;
  const key = async () => {
    if (offline) throw new NetworkError(new Error("offline"));
    return "ahw_session.proof";
  };
  await open(key);
  offline = false;
  await act(async () => goTo({ app: "background" }));
  await act(async () => goTo({ app: "active" }));
  const given = { url: HERE, key: "ahw_session.proof", language: "en" };
  await until(() => expect(JSON.parse(team ?? "null")).toEqual(given));
  offline = true;
  await open(key);
  expect(JSON.parse(team ?? "null")).toEqual(given);
  await open(async () => {
    throw new ApiError(404, "not_found", "Route not found");
  });
  await until(() => expect(team).toBeNull());
});
