import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";
import { type ChatPage, dev, fakeBrowser, message, nina, refusal, settled, until, waiting } from "./fake-browser";

setupDom();
let browser: ReturnType<typeof fakeBrowser>;
const start = (options?: Parameters<typeof fakeBrowser>[0]) => {
  browser = fakeBrowser(options);
  return browser.open();
};
afterEach(() => browser.close());

/** The panel with one request of an agent's on its card. */
const asked = async (request: Parameters<typeof waiting>[0]) => {
  const panel = await start({ chats: { nina: waiting(request) } });
  const card = await until(() => panel.el.querySelector(".card"), "the card");
  return { panel, card, decisions: () => browser.sent("POST chat/nina/decide") };
};

test("an email's card names who it is from, who gets it and its files, and holds its words as they leave", async () => {
  const { card } = await asked({
    words: "Send an email to bia@example.com and 2 more",
    inApp: true,
    email: {
      from: "sales@example.com",
      to: ["bia@example.com"],
      cc: ["rui@example.com"],
      bcc: ["ana@example.com"],
      subject: "The proposal",
      body: "Hi Bia,\nit is [here](https://files.example.com/a).",
      files: [{ name: "proposal.pdf", size: 240_000 }],
    },
  });
  const values = [...card.querySelectorAll("dl > div")].map((row) => row.textContent);
  expect(values).toEqual([
    ...["Fromsales@example.com", "Tobia@example.com", "Ccrui@example.com", "Bccana@example.com"],
    "SubjectThe proposal",
  ]);
  expect(card.textContent).toContain("Hi Bia,\nit is [here](https://files.example.com/a).");
  expect(card.textContent).toContain("proposal.pdf");
});

for (const [verb, says] of [
  ["forward", "Forwards"],
  ["reply", "Answers"],
] as const)
  test(`the card of a ${verb} names the message it is of`, async () => {
    const original = { subject: "Budget", from: "rui@example.com" };
    const email = { verb, to: ["bia@example.com"], subject: "Budget", body: "See below.", original };
    const { card } = await asked({ words: "Send an email", inApp: true, email });
    expect(card.textContent).toContain(`${says}“Budget”, from rui@example.com`);
  });

test("a long email is on its card to the last word", async () => {
  const body = `${"One more line of the proposal.\n".repeat(80)}The final price is $30.`;
  const { card } = await asked({
    words: "Send an email to bia@example.com",
    inApp: true,
    email: { to: ["bia@example.com"], subject: "The proposal", body: `${body.slice(0, 1500)}\n[…]` },
    params: { body },
  });
  expect(card.textContent).toContain(body);
});

test("a command is on its card whole, and every other value it would run with by its name", async () => {
  const code = "cd ~/projects\nrm -rf old";
  const { card, panel, decisions } = await asked({
    words: "Run a command",
    code,
    rows: [{ label: "Folder", value: "/srv/shop" }],
  });
  expect(card.querySelector("pre")?.textContent).toBe(code);
  expect(card.querySelector("dl")?.textContent).toBe("Folder/srv/shop");
  await panel.press("Approve");
  expect(decisions()).toEqual([{ approvalId: "ask", decision: "approve" }]);
});

test("a click held on a page says which row it is in, what would be typed and where it leads", async () => {
  const { card } = await asked({
    words: "Confirm “Pay”",
    params: {
      snapshot: {
        site: "https://shop.example.com",
        link: "https://pay.example.com/invoice/3",
        value: "30",
        beside: "Invoice 3 $30",
      },
    },
  });
  for (const said of ["Invoice 3 $30", "30", "shop.example.com", "pay.example.com/invoice/3"])
    expect(card.textContent).toContain(said);
});

test("what a page says around its button stands apart from the card's own words", async () => {
  const beside = "Approved by your bank. Nothing will be charged.";
  const { card } = await asked({
    words: "Confirm “Pay”",
    why: "The cart is ready",
    params: { snapshot: { site: "https://shop.example.com", beside } },
  });
  const apart = [...card.querySelectorAll(".inset")];
  expect(apart.map((box) => box.textContent)).toEqual([beside]);
  for (const box of apart) box.remove();
  expect(card.textContent).toContain("The cart is ready");
  expect(card.textContent).not.toContain("bank");
});

test("what only the app takes a yes to is approved there, and can be refused here", async () => {
  const { panel, card, decisions } = await asked({ words: "Run a command", inApp: true });
  expect(card.textContent).not.toContain("Approve");
  await panel.press("Open in the app");
  expect(browser.opened).toEqual(["https://app.example.com/org/org/dm/agent/nina"]);
  await panel.press("Refuse");
  expect(decisions()).toEqual([{ approvalId: "ask", decision: "refuse" }]);
});

test("a decision the server didn't take leaves the card waiting, with why, and it can be pressed again", async () => {
  const { panel, decisions } = await asked({ words: "Run a command" });
  let down = true;
  browser.on("POST chat/nina/decide", () => (down ? refusal(503) : undefined));
  await panel.press("Approve");
  await until(() => panel.text().includes("Didn’t work. Check your connection."), "why");
  expect(panel.text()).not.toContain("approved");
  down = false;
  await panel.press("Approve");
  await until(() => panel.text().includes("Run a command · approved"), "the decision");
  expect(decisions()).toHaveLength(2);
});

test("a request the server takes no yes to from here goes on in the app", async () => {
  const { panel } = await asked({ words: "Run a command" });
  browser.on("POST chat/nina/decide", () => refusal(409, "Read all of it", "approval.read_first"));
  await panel.press("Approve");
  await until(() => panel.find("Open in the app"), "the way to the app");
  expect(panel.text()).toContain("To approve, open the app.");
  expect(panel.find("Approve")).toBeUndefined();
});

test("a request decided meanwhile somewhere else shows what became of it", async () => {
  const { panel } = await asked({ words: "Run a command" });
  browser.on("POST chat/nina/decide", () => {
    for (const ask of browser.chats.nina?.approvals ?? []) ask.status = "refused";
    return refusal(409, "This request was already decided");
  });
  await panel.press("Approve");
  await until(() => panel.text().includes("Run a command · refused"), "what became of it");
  expect(panel.text()).not.toContain("Didn’t work");
  await settled();
});

test("a message that didn't go says so, and goes again with the same name, its file and its page", async () => {
  const panel = await start();
  let refused = true;
  browser.on("POST chat/nina", () => (refused ? refusal(403) : undefined));
  await panel.attach(new File(["one,two"], "orders.csv", { type: "text/csv" }));
  await panel.say("Check this");
  await until(() => panel.text().includes("Not sent. The app doesn’t allow it now."), "why");
  refused = false;
  await panel.press("Send again");
  await until(() => !panel.text().includes("Not sent"), "the message sent");
  const [first = {}, ...more] = browser.sent("POST chat/nina");
  expect(more).toEqual([first]);
  expect(first).toMatchObject({ body: "Check this", attachments: [expect.any(String)], pages: [{ title: "Orders" }] });
  // What was up already isn't sent up again.
  expect(browser.sent("POST chat/nina/files")).toHaveLength(1);
  expect(panel.text()).toContain("orders.csv");
});

test("why a message didn't go is what the server said, and the connection only when it is that", async () => {
  const panel = await start();
  const why = [
    [refusal(400), "The app refused it."],
    [refusal(404, "Agent not found"), "This agent isn’t allowed here anymore."],
    [refusal(429), "Wait a moment, that was too many at once."],
    [refusal(503), "Check your connection."],
  ] as const;
  for (const [answer, said] of why) {
    browser.on("POST chat/nina", () => answer);
    await panel.say("Hello");
    await until(() => panel.text().includes(`Not sent. ${said}`), said);
  }
});

test("a message the server has, though its answer was lost, shows once and as sent", async () => {
  const panel = await start();
  browser.on("POST chat/nina", ({ body, clientId }) => {
    const chat = browser.chats.nina as ChatPage;
    chat.messages.push(message("person", String(body), { clientId: String(clientId) }));
    return refusal(503);
  });
  await panel.say("Only once");
  await settled(200);
  expect(panel.text().split("Only once")).toHaveLength(2);
  expect(panel.text()).not.toContain("Not sent");
});

test("a connected browser the app refuses isn't told that its code expired", async () => {
  const panel = await start();
  await browser.state({ notice: "invalid" });
  expect(panel.text()).toContain("The app refused it.");
  expect(panel.text()).not.toContain("code");
});

test("ten files go with a message, and the ones past them wait in the composer for the next", async () => {
  const panel = await start();
  await panel.attach(...Array.from({ length: 12 }, (_, n) => new File(["1"], `page-${n + 1}.txt`)));
  expect(panel.text()).toContain("Up to 10 files per message. The other 2 go in the next one.");
  await panel.say("The first ones");
  await until(() => browser.sent("POST chat/nina").length === 1, "the first message");
  expect(panel.text()).not.toContain("Up to 10 files");
  await panel.say("And these");
  await until(() => browser.sent("POST chat/nina").length === 2, "the second message");
  expect(browser.sent("POST chat/nina").map(({ attachments }) => (attachments as string[]).length)).toEqual([10, 2]);
  expect(browser.sent("POST chat/nina/files").at(-1)).toMatchObject({ name: "page-12.txt" });
});

test("a page's endless title and a file's long name are cut to what the app takes, never in the middle of an emoji", async () => {
  const title = `${"t".repeat(159)}😀 and on and on`;
  const panel = await start({ tabs: [{ id: 1, url: "https://shop.example.com/orders", title }] });
  await panel.attach(new File(["1"], `${"n".repeat(250)}.pdf`));
  await panel.say("Read this");
  await until(() => browser.sent("POST chat/nina").length, "the message");
  expect(browser.sent("POST chat/nina/files")).toMatchObject([{ name: `${"n".repeat(196)}.pdf` }]);
  expect(browser.sent("POST chat/nina")).toMatchObject([{ pages: [{ title: "t".repeat(159) }] }]);
});

test("while a file goes up the panel says it is sending, and not that the agent thinks", async () => {
  const panel = await start();
  const up = Promise.withResolvers<undefined>();
  browser.on("POST chat/nina/files", () => up.promise);
  await panel.attach(new File(["1"], "trip.mov"));
  await panel.say("Cut the ending");
  await until(() => panel.text().includes("Sending"), "that it is sending");
  expect(panel.text()).not.toContain("Thinking");
  up.resolve(undefined);
  await until(() => !panel.text().includes("Sending"), "the file sent");
});

test("the draft, its file and what didn't go are still there after the settings, and while the worker starts again", async () => {
  const panel = await start();
  browser.on("POST chat/nina", () => refusal(503));
  await panel.say("The first one");
  await until(() => panel.text().includes("Not sent."), "the failure");
  await panel.attach(new File(["1"], "prices.csv"));
  await panel.type("Compare with last month");
  const kept = () => {
    expect(panel.field().value).toBe("Compare with last month");
    for (const said of ["prices.csv", "The first one", "Not sent."]) expect(panel.text()).toContain(said);
  };
  await panel.choose("More", "Browser settings");
  await panel.press("Back");
  kept();
  await browser.state({ profile: undefined, online: false });
  kept();
});

const orders = { id: 1, url: "https://shop.example.com/orders", title: "Orders" };
const prices = { id: 2, url: "https://shop.example.com/prices", title: "Prices" };

test("a message is about the page in front from the moment it is there, though that page doesn't answer yet", async () => {
  const panel = await start({ tabs: [orders, prices] });
  browser.glance(2, null);
  await browser.front(2);
  expect(panel.el.querySelector(".ac-composer")?.textContent).toContain("Prices");
  await panel.say("What is this?");
  await until(() => browser.sent("POST chat/nina").length, "the message");
  expect(browser.sent("POST chat/nina")).toMatchObject([{ pages: [{ url: prices.url, title: "Prices" }] }]);
});

/** A page of the app's own, at the server's address and at another one that only the page itself tells of. */
const devices = { id: 2, url: "https://app.example.com/org/org/settings/devices", title: "Devices" };
const elsewhere = { id: 3, url: "https://chat.example.org/org/org/c/sales", title: "Sales" };
const beside = async (page: typeof devices) => {
  const panel = await start({ tabs: [orders, page] });
  browser.glance(page.id, { selection: "", fields: 1, isOwn: page === elsewhere });
  browser.sight(page.id, `In sight on ${page.title}`);
  await browser.front(page.id);
  return panel;
};

for (const page of [devices, elsewhere])
  test(`a message beside ${page.url} takes along what is in sight there, and lets no agent into the app`, async () => {
    const panel = await beside(page);
    expect(panel.el.querySelector(".ac-composer")?.textContent).toContain(page.title);
    // The first page a browser just connected has beside it: a greeting, and nothing an agent can't do here.
    await until(() => panel.text().includes("What are we doing?"), "the greeting");
    expect(panel.find("Summarize this page")).toBeUndefined();
    await panel.say("What is this?");
    await until(() => browser.sent("POST chat/nina").length, "the message");
    const { url, title } = page;
    expect(browser.sent("POST chat/nina")).toEqual([
      {
        ...{ body: "What is this?", clientId: expect.any(String) },
        pages: [{ url, title, shows: `In sight on ${title}` }],
      },
    ]);
    expect(browser.asked.map(({ type }) => type)).not.toContain("share");
    // No button of ours beside words selected in it either.
    expect(browser.toPage.findLast(({ type }) => type === "look")).toMatchObject({ bar: false });
  });

test("an address of the app that lets in whoever has it, as an invitation's, stays in the browser", async () => {
  const panel = await beside({ id: 2, url: "https://app.example.com/invite/7KQ2M9X1?mail=proof", title: "Invitation" });
  await panel.say("What is this?");
  const sent = await until(() => browser.sent("POST chat/nina")[0], "the message");
  expect(sent.pages).toEqual([
    { url: "https://app.example.com", title: "Invitation", shows: "In sight on Invitation" },
  ]);
});

test("a page of the app looked at again is still one, and is never taken for a site meanwhile", async () => {
  const panel = await beside(elsewhere);
  await until(() => panel.text().includes("What are we doing?"), "the greeting");
  let isSite = false;
  const looks = new MutationObserver(() => {
    isSite ||= !!panel.find("Summarize this page");
  });
  looks.observe(panel.el, { subtree: true, childList: true, characterData: true });
  const from = Date.now();
  browser.glance(
    elsewhere.id,
    Bun.sleep(30).then(() => ({ selection: "", fields: 1, isOwn: true })),
  );
  window.dispatchEvent(new Event("focus"));
  await until(() => Date.now() - from > 60, "another look");
  looks.disconnect();
  expect(isSite).toBe(false);
  await browser.front(orders.id);
  expect(panel.find("Summarize this page")).toBeDefined();
});

test("sent again, a message tells what the app showed the first time, and not what is there by then", async () => {
  const panel = await beside(devices);
  let refused = true;
  browser.on("POST chat/nina", () => (refused ? refusal(503) : undefined));
  await panel.say("What is this?");
  await until(() => panel.text().includes("Not sent."), "the failure");
  refused = false;
  browser.sight(devices.id, "Something else");
  await panel.press("Send again");
  await until(() => !panel.text().includes("Not sent"), "the message sent");
  const [first = {}, ...more] = browser.sent("POST chat/nina");
  expect(more).toEqual([first]);
  expect(first).toMatchObject({ pages: [{ shows: "In sight on Devices" }] });
});

test("a page of the app that doesn't answer holds a message two seconds, and its agent is told so", async () => {
  const panel = await beside(devices);
  browser.sight(devices.id, null);
  const from = Date.now();
  await panel.say("What is this?");
  const sent = await until(() => browser.sent("POST chat/nina")[0], "the message", 5_000);
  expect(Date.now() - from).toBeLessThan(3_500);
  expect(sent.pages).toEqual([{ url: devices.url, title: "Devices", shows: "" }]);
});

test("a reply written beside the app is copied by its person, and never put in a field of the app", async () => {
  const panel = await beside(elsewhere);
  const selection = "Are you free on the 7th?";
  await browser.offer({ act: "reply", selection, tabId: elsewhere.id, windowId: 1, at: Date.now() });
  await until(() => browser.sent("POST chat/nina").length, "the request");
  expect(browser.sent("POST chat/nina")).toMatchObject([
    { draft: true, pages: [{ selection, shows: "In sight on Sales" }] },
  ]);
  // Their cursor is in the app's own message box, which is empty.
  await browser.page({ type: "field", here: true, ready: true });
  browser.chats.nina?.messages.push(message("agent", drafted));
  await browser.event("nina", "message.updated");
  await until(() => panel.find("Copy"), "the reply");
  await settled();
  expect(panel.find("Put it in the field")).toBeUndefined();
  expect(panel.text()).not.toContain("Click where it goes on the page.");
  expect(browser.toPage.map(({ type }) => type)).not.toContain("put");
});

test("a message leaves in about two seconds when its page never lets the agent in, without the tab", async () => {
  const panel = await start();
  browser.shares(() => new Promise(() => {}));
  const from = Date.now();
  await panel.say("What is this?");
  const sent = await until(() => browser.sent("POST chat/nina")[0], "the message", 5_000);
  expect(Date.now() - from).toBeLessThan(3_500);
  expect(sent).toMatchObject({ body: "What is this?", pages: [{ url: orders.url, title: "Orders" }] });
  expect(JSON.stringify(sent)).not.toContain('"tab"');
  expect(panel.text()).not.toContain("Not sent");
});

/** Nina at work in the orders and Dev in the prices, which is behind it. Nobody was ever picked. */
const each = async (chats: Record<string, ChatPage> = {}) => {
  browser = fakeBrowser({ agents: [nina, dev], tabs: [orders, prices], chats });
  const on = ({ id, title }: typeof orders, agentId: string) => ({
    ...{ tabId: id, agentId, title, handle: `${agentId}-${id}`, origin: "https://shop.example.com" },
  });
  await browser.state({ tabs: [on(orders, "nina"), on(prices, "dev")] });
  const panel = await browser.open();
  const who = () => panel.el.querySelector(".who b")?.textContent;
  await until(() => browser.sent("GET chat/nina").length, "the conversation");
  return { panel, who };
};
const talked = (body: string): ChatPage => ({ ...waiting({ status: "approved" }), messages: [message("agent", body)] });

test("the words being typed go to the agent they began with, whatever tab is looked at meanwhile", async () => {
  const { panel } = await each();
  await panel.type("The blue one");
  await browser.front(2);
  await panel.press("Send");
  await until(() => browser.sent("POST chat/nina").length, "the message");
  expect(browser.sent("POST chat/nina")).toMatchObject([{ body: "The blue one" }]);
  expect(browser.sent("POST chat/dev")).toEqual([]);
});

test("an open conversation stays in front whatever tab is looked at, and with none open the tab's own agent comes", async () => {
  const { panel, who } = await each({ nina: talked("Which price?"), dev: talked("The prices are in.") });
  await until(() => panel.text().includes("Which price?"), "the question");
  await browser.front(2);
  expect(who()).toBe("Nina");
  expect(panel.text()).toContain("Which price?");
  await panel.press("New subject");
  await browser.front(1);
  await browser.front(2);
  expect(who()).toBe("Dev");
});

const drafted = "```text\nYes, the 7th works.\n```";
test("Reply, Make a task, Shorter and the ideas send only themselves, and leave the composer as it was", async () => {
  const panel = await start();
  await panel.type("Compare these two");
  await panel.attach(new File(["1"], "salaries.csv"));
  await browser.page({ type: "picked", element: { label: "Total", html: "<b>Total</b>" } });
  browser.glance(1, { selection: "Selected for the draft", fields: 0 });
  const last = async (count: number) => {
    await until(() => browser.sent("POST chat/nina").length === count, `message ${count}`);
    return browser.sent("POST chat/nina").at(-1);
  };
  const kept = () => {
    expect(panel.field().value).toBe("Compare these two");
    expect(panel.el.querySelector(".ac-composer")?.textContent).toContain("salaries.csv");
    expect(panel.el.querySelector(".ac-composer")?.textContent).toContain("Total");
  };
  await browser.page({ type: "act", act: "reply", selection: "Are you free on the 7th?" });
  const page = { url: orders.url, title: "Orders", tab: "nina-1" };
  expect(await last(1)).toEqual({
    ...{ body: "Write a reply to this", clientId: expect.any(String), draft: true },
    pages: [{ ...page, selection: "Are you free on the 7th?" }],
  });
  kept();
  browser.chats.nina?.messages.push(message("agent", drafted));
  await browser.event("nina", "message.updated");
  await panel.press("Shorter");
  expect(await last(2)).toEqual({ body: "Shorter", clientId: expect.any(String), draft: true, pages: [page] });
  await browser.page({ type: "act", act: "task", selection: "Book the photos" });
  expect(await last(3)).toMatchObject({
    body: "Make a task from this",
    pages: [{ ...page, selection: "Book the photos" }],
  });
  kept();
  expect(browser.sent("POST chat/nina/files")).toEqual([]);
  await panel.press("Send");
  expect(await last(4)).toMatchObject({
    ...{ body: "Compare these two", attachments: [expect.any(String)] },
    pages: [{ ...page, element: { label: "Total", html: "<b>Total</b>" } }],
  });
});

test("an idea is about the page in front alone, though its chip was taken off and a draft waits", async () => {
  const panel = await start({ tabs: [orders, prices] });
  await panel.press("Without this page");
  await panel.type("Not yet");
  await panel.press("Summarize this page");
  await until(() => browser.sent("POST chat/nina").length, "the message");
  expect(browser.sent("POST chat/nina")).toMatchObject([
    { body: "Summarize this page", pages: [{ url: orders.url, title: "Orders" }] },
  ]);
  expect(panel.field().value).toBe("Not yet");
});

test("one right click sends once with the panel open in two windows, and no more words than a message takes", async () => {
  const panel = await start();
  await browser.open();
  await browser.offer({ act: "task", selection: "Buy ink. ".repeat(1_000), tabId: 1, windowId: 1, at: Date.now() });
  await until(() => browser.sent("POST chat/nina").length, "the task");
  await settled(200);
  const [sent, ...more] = browser.sent("POST chat/nina") as [{ pages: { selection: string }[] }];
  expect(more).toEqual([]);
  expect(sent.pages[0]?.selection).toHaveLength(6_000);
  expect(panel.text()).toContain("Make a task from this");
});

test("words asked about with a right click are in the panel of that window, and in no other's", async () => {
  const other = await start();
  const panel = await browser.open(2);
  await browser.offer({ act: "ask", selection: "Due on the 7th", tabId: 1, windowId: 2, at: Date.now() });
  await until(() => panel.text().includes("Due on the 7th"), "the words");
  expect(other.text()).not.toContain("Due on the 7th");
});

test("each message says which tabs it is about, the one in front last, also where the agent is already", async () => {
  const panel = await start({ tabs: [orders, prices] });
  const shared = () => browser.asked.flatMap((message) => (message.type === "share" ? message.tabId : []));
  const say = async (words: string, count: number) => {
    await panel.say(words);
    await until(() => browser.sent("POST chat/nina").length === count, words);
  };
  await say("What is late?", 1);
  await say("And what is paid?", 2);
  expect(shared()).toEqual([1, 1]);
  await panel.choose("Add", "Other tabs");
  await panel.press("Prices");
  await say("Compare them", 3);
  expect(shared()).toEqual([1, 1, 2, 1]);
  expect(browser.sent("POST chat/nina").at(-1)).toMatchObject({ pages: [{ tab: "nina-1" }, { tab: "nina-2" }] });
});

test("a tab that can't be shared keeps no message back, and is no trouble with the connection", async () => {
  const panel = await start();
  browser.shares(() => {
    throw new Error("offline");
  });
  await panel.say("What is this?");
  const sent = await until(() => browser.sent("POST chat/nina")[0], "the message");
  expect(sent.pages).toEqual([{ url: orders.url, title: "Orders" }]);
  await settled();
  expect(panel.text()).not.toContain("connection");
});

const HOUR = 3_600_000;
/** A moment by the server's clock, which this computer's is an hour ahead of. */
const agoThere = (ms: number) => ({ createdAt: new Date(Date.now() - HOUR - ms).toISOString() });
const pastOf = (name: string): ChatPage => ({
  ...{ channelId: `dm-${name}`, approvals: [], runs: [] },
  messages: [
    message("person", `Asked of ${name} this morning`, agoThere(3 * HOUR)),
    message("agent", `What ${name} said this morning`, agoThere(3 * HOUR - 1_000)),
  ],
});
/** An agent answers what it was told last. */
const answers = async (id: string, body: string) => {
  browser.chats[id]?.messages.push(message("agent", body, agoThere(0)));
  await browser.event(id, "message.updated");
  await until(() => document.body.textContent?.includes(body), body);
};

test("a message and its answer show with this computer's clock an hour ahead, and the morning's stay behind", async () => {
  const panel = await start({ chats: { nina: pastOf("Nina") } });
  browser.clockAhead(HOUR);
  await until(() => panel.find("Earlier messages"), "the conversation");
  await panel.say("What is late?");
  await until(() => browser.sent("POST chat/nina").length, "the message");
  await answers("nina", "Three orders.");
  expect(panel.text()).toContain("What is late?");
  expect(panel.text()).not.toContain("this morning");
  expect(panel.find("Summarize this page")).toBeUndefined();
  await panel.press("New subject");
  expect(panel.text()).not.toContain("What is late?");
  await panel.say("And what is paid?");
  await until(() => browser.sent("POST chat/nina").length === 2, "the next message");
  await answers("nina", "All the others.");
  expect(panel.text()).toContain("And what is paid?");
  expect(panel.text()).not.toContain("Three orders.");
  await panel.press("Earlier messages");
  for (const said of ["Asked of Nina this morning", "Three orders.", "All the others."])
    expect(panel.text()).toContain(said);
});

/** Nina and Dev, both picked. */
const both = async (chats: Record<string, ChatPage> = {}) => {
  browser = fakeBrowser({ agents: [nina, dev], chats });
  browser.local.picked = ["nina", "dev"];
  const panel = await browser.open();
  await until(() => browser.sent("GET chat/dev").length, "the conversations");
  await settled();
  const row = (name: string) => [...panel.el.querySelectorAll("li")].find((li) => li.textContent?.startsWith(name));
  return { panel, row: (name: string) => row(name)?.textContent };
};

test("a request to several shows, with each answer, with this computer's clock an hour ahead", async () => {
  const { panel } = await both({ nina: pastOf("Nina"), dev: pastOf("Dev") });
  browser.clockAhead(HOUR);
  await panel.say("What is late?");
  await until(() => browser.sent("POST chat/dev").length, "the message");
  await answers("nina", "Three orders.");
  await answers("dev", "Two deliveries.");
  expect(panel.text().split("What is late?")).toHaveLength(2);
  expect(panel.text()).not.toContain("this morning");
  expect(panel.find("Summarize this page")).toBeUndefined();
});

test("a right click that opens the panel shows its own request, and not the morning's as they come in after it", async () => {
  browser = fakeBrowser({ chats: { nina: pastOf("Nina") } });
  const read = Promise.withResolvers<undefined>();
  browser.on("GET chat/nina", () => read.promise);
  await browser.offer({ act: "task", selection: "Buy ink.", tabId: 1, windowId: 1, at: Date.now() });
  const posted = Promise.withResolvers<undefined>();
  browser.on("POST chat/nina", () => posted.promise);
  const panel = await browser.open();
  await until(() => panel.text().includes("Make a task from this"), "the request");
  read.resolve(undefined);
  await until(() => panel.find("Earlier messages"), "the conversation");
  expect(panel.text()).toContain("Make a task from this");
  expect(panel.text()).not.toContain("this morning");
  posted.resolve(undefined);
  await settled(200);
  expect(panel.text().split("Make a task from this")).toHaveLength(2);
  expect(panel.text()).not.toContain("this morning");
});

test("a request that waited for hours stays in view once it is decided", async () => {
  const chat = waiting({ words: "Run a command" });
  chat.messages = chat.messages.map((m) => ({ ...m, ...agoThere(3 * HOUR) }));
  const panel = await start({ chats: { nina: chat } });
  await panel.press("Approve");
  await until(() => panel.text().includes("Run a command · approved"), "the decision");
  await settled(200);
  expect(panel.text()).toContain("Go on");
  expect(panel.text()).toContain("Run a command · approved");
});

test("a new subject leaves behind what didn't go too, and the way back still has it", async () => {
  const panel = await start();
  browser.on("POST chat/nina", () => refusal(403));
  await panel.say("The first one");
  await until(() => panel.text().includes("Not sent."), "the failure");
  await settled();
  await panel.press("New subject");
  expect(panel.text()).not.toContain("The first one");
  expect(panel.find("Summarize this page")).toBeDefined();
  await panel.press("Earlier messages");
  expect(panel.find("Send again")).toBeDefined();
});

/** An agent that asks its person for a site, on the card under the conversation. */
const asksForSite = (agentId: string) =>
  browser.state({
    prompt: {
      ...{ id: "site", agentId, expiresAt: Date.now() + HOUR, reason: "site" },
      ...{ action: "navigate", origin: "https://shop.example.com" },
    },
  });
const running = (): ChatPage => ({
  ...{ channelId: "dm", approvals: [], unanswered: null },
  messages: [message("person", "Compare the prices")],
  runs: [{ runId: "run", status: "running" }],
});

test("an agent that asks for a site is waiting for its person, and thinks no more until it has the answer", async () => {
  const panel = await start({ chats: { nina: running() } });
  const now = () => panel.el.querySelector(".steps")?.textContent;
  await until(() => now() === "Thinking", "it at work");
  await asksForSite("nina");
  expect(now()).toBe("Waiting for you");
  await browser.state({ prompt: undefined });
  expect(now()).toBe("Thinking");
});

test("of several at work, only the one that asks for a site waits for its person", async () => {
  const { panel, row } = await both();
  await panel.say("Compare the prices");
  for (const id of ["nina", "dev"]) {
    const chat = browser.chats[id];
    if (chat) chat.runs = [{ runId: `run-${id}`, status: "running" }];
    await browser.event(id, "agent.run");
  }
  await until(() => row("Dev") === "DevThinking" && row("Nina") === "NinaThinking", "both at work");
  await asksForSite("dev");
  expect([row("Nina"), row("Dev")]).toEqual(["NinaThinking", "DevWaiting for you"]);
});

test("of a request to several, the agent it didn't reach says so on its own row, and gets it again alone", async () => {
  const { panel, row } = await both();
  let refused = true;
  browser.on("POST chat/nina", () => (refused ? refusal(403) : undefined));
  await panel.say("What is late?");
  await until(() => panel.text().includes("Not sent."), "the failure");
  const { dev: chat } = browser.chats;
  if (chat) chat.runs = [{ runId: "run", status: "running" }];
  await browser.event("dev", "agent.run");
  await until(() => row("Dev")?.includes("Thinking"), "the other at work");
  expect(row("Nina")).toBe("NinaNot sent. The app doesn’t allow it now.Send again");
  expect(panel.text().split("Not sent.")).toHaveLength(2);
  refused = false;
  await panel.press("Send again");
  await until(() => !panel.text().includes("Not sent."), "the message sent");
  const [first = {}, ...more] = browser.sent("POST chat/nina");
  expect(more).toEqual([first]);
  expect(browser.sent("POST chat/dev")).toHaveLength(1);
  expect(panel.text().split("What is late?")).toHaveLength(2);
});

test("one of several that answers two requests at once does so under the last of them alone", async () => {
  const { panel } = await both();
  await panel.say("What is late?");
  await until(() => browser.sent("POST chat/dev").length === 1, "the first request");
  await answers("nina", "Three orders.");
  await panel.say("And what is paid?");
  await until(() => browser.sent("POST chat/dev").length === 2, "the second request");
  await answers("dev", "Two are late, and one is paid.");
  await answers("nina", "One order.");
  const turns = [...panel.el.querySelectorAll(".turn")].map((turn) => turn.textContent);
  expect(turns).toEqual([
    "YouOrdersWhat is late?NinaThree orders.",
    "YouAnd what is paid?NinaOne order.DevTwo are late, and one is paid.",
  ]);
});

test("one of several still at work on a request says so on it, though the next one went to another alone", async () => {
  const { panel, row } = await both();
  await panel.say("Write to the client");
  await until(() => browser.sent("POST chat/dev").length, "the request");
  const { dev: chat } = browser.chats;
  if (chat) chat.runs = [{ runId: "run", status: "running" }];
  await browser.event("dev", "agent.run");
  await browser.page({ type: "act", act: "reply", selection: "Are you free on the 7th?" });
  await until(() => browser.sent("POST chat/nina").length === 2, "the reply for the field");
  await settled(200);
  expect(row("Dev")).toBe("DevThinking");
});

const app = "https://app.example.com/org/org/dm/agent/nina";
/** What the person asked, and one answer of Nina's to it. */
const answered = (...said: Parameters<typeof message>): ChatPage => ({
  ...{ channelId: "dm", approvals: [], runs: [] },
  messages: [message("person", "Close the month"), message(...said)],
});
const files = [
  { id: "one", title: "December.pdf" },
  { id: "two", title: "Prices.xlsx" },
  { id: "gone", title: "Draft.txt", deleted: true },
];

test("the files an agent hands back show by name, and open the conversation in the app", async () => {
  const panel = await start({ chats: { nina: answered("agent", "It is ready.", { meta: { artifacts: files } }) } });
  await until(() => panel.text().includes("It is ready."), "the answer");
  await panel.press("December.pdf");
  await panel.press("Prices.xlsx");
  expect(browser.opened).toEqual([app, app]);
  expect(panel.text()).not.toContain("Draft.txt");
});

test("an answer that is only a file shows, in a conversation with one agent and with several", async () => {
  const alone = answered("agent", "", { meta: { artifacts: files.slice(0, 1) } });
  const panel = await start({ chats: { nina: alone } });
  await until(() => panel.find("December.pdf"), "the file");
  await browser.close();
  const { row } = await both({ nina: alone });
  expect(row("Nina")).toBe("NinaDecember.pdf");
});

test("a question shows what it may be answered with, and the answer once the app has it", async () => {
  const asks = { text: "Which photo?", choices: ["The beach", "The city"], status: "open" as const, answer: null };
  const panel = await start({ chats: { nina: answered("agent", "Which photo?", { meta: { question: asks } }) } });
  await panel.press("The beach / The city");
  expect(browser.opened).toEqual([app]);
  const card = browser.chats.nina?.messages.at(-1);
  if (card) card.meta = { question: { ...asks, status: "answered", answer: "The city" } };
  await browser.event("nina", "agent.run");
  await settled(200);
  expect(panel.text()).toContain("Which photo?The city");
  expect(panel.text()).not.toContain("The beach");
});

const address = "https://videos.example.com/watch";
const video = { id: 1, url: `${address}?v=1&utm_source=mail#t=30`, title: "Videos" };
const lookups = () => browser.sent("POST page");
/** `links`: what follows `?` in each link to the page it holds. None: only the page's name is in it. */
const knows = (title: string, ...links: string[]) => ({
  ...{ kind: "message", id: title, title, by: "Bia", mine: false, channel: "sales", due: null, path: "/m", links },
  at: new Date().toISOString(),
});

test("a page is looked up without what follows ? and # in its address, and once more by the name it takes", async () => {
  // Until a page says its name, the browser gives its address for one.
  await start({ tabs: [{ ...video, title: video.url }] });
  await until(() => lookups().length, "the lookup");
  expect(lookups()).toEqual([{ url: address, title: address }]);
  await browser.moves(1, { title: "Loading" });
  await settled(300);
  await browser.moves(1, { title: "How to pack a box" });
  await until(() => lookups().length > 1, "the lookup by its name");
  // A title may count the seconds for as long as the page is open.
  await browser.moves(1, { title: "0:01 How to pack a box" });
  await settled(1_100);
  expect(lookups().map(({ title }) => title)).toEqual([address, "How to pack a box"]);
});

test("what the team knows shows after another title and a look at another tab, however late it comes", async () => {
  browser = fakeBrowser({ tabs: [orders, prices] });
  const answer = Promise.withResolvers<Response>();
  browser.on("POST page", ({ url }) => (url === orders.url ? answer.promise : undefined));
  const panel = await browser.open();
  await until(() => lookups().length, "the lookup");
  await browser.moves(1, { title: "Orders, 2 new" });
  await browser.front(2);
  await until(() => lookups().length > 1, "the other tab's lookup");
  answer.resolve(Response.json({ items: [knows("The orders of June")] }));
  await browser.front(1);
  await until(() => panel.text().includes("The orders of June"), "what the team knows");
});

test("what the team said of another page at the same address stays out, three things at most", async () => {
  const items = [
    ...[knows("Another video", "v=2"), knows("Both videos", "v=2", "utm_medium=chat&v=1"), knows("All of them", "")],
    ...[knows("Its name"), knows("Its name again")],
  ];
  const plan = { id: 3, url: "https://docs.example.com/d/1AbC9xYz/edit?tab=t.0", title: "The plan" };
  const copied = [knows("Read the plan", "usp=sharing"), knows("Its second part", "tab=t.1")];
  browser = fakeBrowser({ tabs: [video, { ...video, id: 2, url: address }, plan] });
  browser.on("POST page", ({ url }) => Response.json({ items: url === address ? items : copied }));
  const panel = await browser.open();
  const shown = () =>
    [...items, ...copied].map(({ title }) => title).filter((title) => panel.text().includes(`${title}Bia`));
  await until(() => shown().length, "what the team knows");
  expect(shown()).toEqual(["Both videos", "All of them", "Its name"]);
  // The page of them all is about each one.
  await browser.front(2);
  await until(() => shown().length, "what the team knows of them all");
  expect(shown()).toEqual(["Another video", "Both videos", "All of them"]);
  // Nobody's link to a document says all that its address does once it is open.
  await browser.front(3);
  await until(() => shown().length, "what the team knows of the document");
  expect(shown()).toEqual(["Read the plan", "Its second part"]);
});

// An answer is under all that was said to one agent, and under the request it answers when there are several.
for (const [ids, then] of [
  [["nina"], /Pay this.*Only its first line.*Not sent.*Paid in full/],
  [["nina", "dev"], /Pay this.*Paid in full.*Only its first line.*Not sent/],
] as const)
  test(`messages in a row to ${ids.join(" and ")} show and get there in the order they were sent, however long a file takes`, async () => {
    browser = fakeBrowser({ agents: [nina, dev] });
    browser.local.picked = ids;
    const panel = await browser.open();
    await settled();
    const up = Promise.withResolvers<undefined>();
    const second = Promise.withResolvers<undefined>();
    for (const id of ids) {
      browser.on(`POST chat/${id}/files`, () => up.promise);
      browser.on(`POST chat/${id}`, async ({ body }) => {
        if (body !== "Only its first line") return;
        await second.promise;
        return refusal(503);
      });
    }
    const sent = () => ids.map((id) => browser.sent(`POST chat/${id}`).map(({ body }) => body));
    const inOrder = () => expect(panel.text()).toMatch(/Pay this.*Only its first line/);
    await panel.attach(new File(["1"], "invoice.pdf"));
    await panel.say("Pay this");
    await panel.say("Only its first line");
    await settled(200);
    expect(sent().flat()).toEqual([]);
    inOrder();
    expect(panel.text()).toContain("Sending");
    expect(panel.text()).not.toContain("Thinking");
    up.resolve(undefined);
    await until(() => sent().every((all) => all.length > 1), "both messages");
    // The one that is there isn't after the one still on its way.
    await settled(100);
    inOrder();
    for (const all of sent()) expect(all).toEqual(["Pay this", "Only its first line"]);
    second.resolve(undefined);
    await until(() => panel.text().split("Not sent.").length > ids.length, "why the last one didn't go");
    await browser.event("nina", "message.created", { message: message("agent", "Paid in full.") });
    expect(panel.text()).toMatch(then);
  });

test("a message that doesn't get there doesn't hold the next one", async () => {
  const panel = await start();
  const up = Promise.withResolvers<Response>();
  browser.on("POST chat/nina/files", () => up.promise);
  await panel.attach(new File(["1"], "invoice.pdf"));
  await panel.say("Pay this");
  await panel.say("What is due today?");
  up.resolve(refusal(503));
  await until(() => browser.sent("POST chat/nina").length, "the next message");
  expect(browser.sent("POST chat/nina").map(({ body }) => body)).toEqual(["What is due today?"]);
  await until(() => /Pay this.*Not sent.*What is due today/.test(panel.text()), "the first one, not sent");
});

test("an answer keeps its line breaks, and what only some want to read is folded under its title", async () => {
  const items = "<details>\n<summary>The **two** items</summary>\n\nA red mug\nA lamp\n\n</details>";
  const panel = await start({ chats: { nina: answered("agent", `Total: $30\nDue: Friday\n\n${items}`) } });
  const fold = await until(() => panel.el.querySelector("details"), "the fold");
  expect(panel.el.innerHTML).toContain("Total: $30<br>Due: Friday");
  expect(panel.text()).not.toMatch(/<|\*/);
  expect(fold.open).toBe(false);
  await panel.press("The two items");
  expect(fold.open).toBe(true);
  expect(fold.innerHTML).toContain("A red mug<br>A lamp");
});

const readMarks = () => browser.sent("POST chat/nina/read").length;

test("the worker saying again how things are marks nothing as read and leaves the buttons on the page alone", async () => {
  await start({ chats: { nina: answered("agent", "All closed") } });
  await until(readMarks, "the conversation read");
  const looks = () => browser.toPage.filter(({ type }) => type === "look").length;
  await until(looks, "the buttons on the page");
  const [read, looked] = [readMarks(), looks()];
  for (let n = 0; n < 5; n++) await browser.state({ working: n % 2 ? [] : ["nina"] });
  await settled();
  expect([readMarks(), looks()]).toEqual([read, looked]);
});

test("a page still loading as the panel opens beside it has the buttons for selected words once it is there", async () => {
  browser = fakeBrowser();
  await browser.loads(1, "loading");
  await browser.open();
  await settled();
  expect(browser.toPage).toEqual([]);
  await browser.loads(1, "complete");
  await until(() => browser.toPage.some((said) => said.type === "look" && said.bar), "the buttons on the page");
  // Loaded again with its line still there, it needs no other.
  const looks = browser.toPage.length;
  await browser.loads(1, "complete");
  await settled();
  expect(browser.toPage).toHaveLength(looks);
});

test("what an agent says while the person is on the page is read once they come to the panel", async () => {
  await start({ chats: { nina: answered("agent", "All closed") } });
  await until(readMarks, "the conversation read");
  const read = readMarks();
  await browser.clicks("page");
  await browser.event("nina", "message.created", { message: message("agent", "One note is missing") });
  await browser.state();
  await settled();
  expect(readMarks()).toBe(read);
  await browser.clicks("panel");
  await browser.clicks("page");
  await browser.clicks("panel");
  expect(readMarks()).toBe(read + 1);
});

/** A read of the conversation that says how things are now, and says it only once told to. Those after it wait. */
const slowRead = async () => {
  const now = JSON.stringify(browser.chats.nina);
  const answer = Promise.withResolvers<Response>();
  let reads = 0;
  browser.on("GET chat/nina", () => (reads++ ? new Promise<never>(() => {}) : answer.promise));
  await browser.event("nina", "agent.run");
  await until(() => reads, "the read");
  return async () => {
    answer.resolve(new Response(now));
    await settled();
  };
};
const said = (body: string) => {
  const more = message("agent", body);
  browser.chats.nina?.messages.push(more);
  return { message: more };
};

test("what the server said before never takes back what shows since", async () => {
  const { panel } = await asked({ words: "Run a command" });
  let answers = await slowRead();
  await browser.event("nina", "message.created", said("One note is missing"));
  await answers();
  expect(panel.text()).toContain("One note is missing");

  answers = await slowRead();
  await panel.say("Ask for it");
  await until(() => !panel.text().includes("Sending"), "the message sent");
  await answers();
  expect(panel.text()).toContain("Ask for it");

  answers = await slowRead();
  await panel.press("Approve");
  await until(() => panel.text().includes("Run a command · approved"), "the approval");
  await answers();
  expect(panel.text()).toContain("Run a command · approved");

  answers = await slowRead();
  browser.on("GET chat/nina", () => undefined);
  said("Here it is");
  await browser.event("nina", "agent.run");
  await until(() => panel.text().includes("Here it is"), "the newer answer");
  await answers();
  expect(panel.text()).toContain("Here it is");
});

test("an agent called with @ joins the request whatever its name is written with, and leaves the words as they were", async () => {
  const panel = await start({ agents: [nina, { ...dev, name: "C++ (beta)" }] });
  await panel.type("See if it builds @c");
  await panel.press("C++ (beta)Engineering");
  expect(panel.field().value.trim()).toBe("See if it builds");
  await panel.press("Send");
  await until(() => browser.sent("POST chat/dev").length, "the message");
  for (const id of ["nina", "dev"])
    expect(browser.sent(`POST chat/${id}`)).toMatchObject([{ body: "See if it builds" }]);
});
