import { expect, test } from "bun:test";
import { styleOf } from "../native";
import { ORG_ID, on, phone, press, seedState, show, until } from "../render";

const { MessageText } = await import("../../src/features/chat/MessageText");
const { DeleteAccountScreen } = await import("../../src/features/me/DeleteAccountScreen");
const { ownLinkHref } = await import("../../src/features/links/app-links");
const { serverUrl } = await import("../../src/lib/server");

test("a link in a message to a page the app has opens it here, in its words or in a table; any other site on the web", async () => {
  const page = (path: string) => `${serverUrl()}/org/${ORG_ID}/${path}`;
  const here = (path: string) => ownLinkHref(page(path), serverUrl());
  await show(
    <MessageText
      body={`See [the roles](${page("settings/roles")}) or [the news](https://example.com/news).

| Page |
|---|
| [Routines](${page("routines")}) |`}
    />,
  );
  await press("the roles");
  await press("the news");
  await press("Routines");
  expect(here("routines")).toContain("routines");
  expect(phone.opened).toEqual([here("settings/roles"), here("routines")]);
  expect(phone.links).toEqual(["https://example.com/news"]);
});

test("a line never ends on a link's mark with its words on the next one", async () => {
  const state = seedState();
  const [file, task] = ["0193c2f0-0000-7000-8000-000000000001", "0193c2f0-0000-7000-8000-000000000002"] as const;
  state.idRefs = {
    [file]: { kind: "file", id: file, title: "Trip plan", artifactKind: "document", fileName: null, contentType: null },
    [task]: { kind: "task", id: task, number: 42, title: "Book the train" },
  };
  const body = `https://example.com/plan https://github.com/acme/trips/pull/7 [prices](https://example.com/prices) ${file} ${task}`;
  await show(<MessageText body={body} />, { state });
  await until(() => on().queryByText("Trip plan") !== null);
  // What stands between each mark (the views of a paragraph) and the words after it.
  const gaps = new Map<string, string>();
  const walk = document.createTreeWalker(document.body);
  for (let gap: string | null = null, node = walk.nextNode(); node; node = walk.nextNode()) {
    if (node instanceof Element && styleOf(node).width !== undefined) gap = "";
    if (node.nodeType !== Node.TEXT_NODE || gap === null) continue;
    const text = node.textContent ?? "";
    if (/\w/.test(text)) {
      gaps.set(text, gap);
      gap = null;
    } else gap += text;
  }
  // The characters no line breaks beside: any other space there is a place for one to end.
  for (const words of ["example.com/plan", "trips", "#7", "prices", "Trip plan", "#42 Book the train"])
    expect([words, gaps.get(words)]).toEqual([
      words,
      expect.stringMatching(/^[\u00a0\u202f\u2060](.*[\u00a0\u202f\u2060])?$/),
    ]);
});

test("a chart block that can't be drawn shows its data as a table, never its JSON", async () => {
  const odd = {
    type: "radar",
    title: "Orders",
    labels: ["Mon", "Tue"],
    series: [{ name: "Online", values: [3, "about 5"] }],
  };
  await show(<MessageText body={`\`\`\`chart\n${JSON.stringify(odd)}\n\`\`\``} />);
  for (const said of ["Orders", "Online", "Tue", "about 5"]) expect(on().queryByText(said)).toBeTruthy();
  expect(on().queryByText(/"series"/)).toBeNull();
});

test("deleting my account, the workspace only I own opens its people here, never on the web", async () => {
  const state = seedState();
  state.deletionPlan = {
    closes: [],
    leaves: [],
    soleOwner: [{ id: ORG_ID, name: "Acme" }],
    computers: [],
    staysBehind: [],
    serverOwner: false,
  };
  await show(<DeleteAccountScreen />, { state });
  await press("Open People");
  expect(phone.opened).toEqual([ownLinkHref(`${serverUrl()}/org/${ORG_ID}/settings/members`, serverUrl())]);
  expect(phone.links).toEqual([]);
});
