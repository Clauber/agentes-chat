import { afterEach, expect, test } from "bun:test";
import { createMemoryPubSub } from "@agenteschat/adapters";
import { schema } from "@agenteschat/db";
import { createIssue, type TeamKnows } from "@agenteschat/engine";
import { browserFixture, read } from "./browser-fixture";
import type { TestServer } from "./harness";

let t: TestServer;
afterEach(async () => {
  await t.close();
});

test("beside a page the panel shows what the workspace says of it, as its owner may read it", async () => {
  const fixture = await browserFixture();
  ({ t } = fixture);
  const { owner, orgId, api, channelId, extension, say } = fixture;
  const page = { url: "https://crm.example.com/deals/7?token=secret", title: "Padaria Modelo · CRM" };
  const knows = async (about: object = page) =>
    (await read<{ items: TeamKnows[] }>(await extension("page", about))).items;
  expect(await knows()).toEqual([]);

  const post = (body: string) => owner(`${api}/channels/${channelId}/messages`, { json: { body } });
  await post("They asked for [three payments](https://crm.example.com/deals/7?tab=notes).");
  await post("Another deal: https://crm.example.com/deals/70");
  await post("https://crm.example.com/deals/7");
  await post("https://crm.example.com/deals/7，合同今天签好");
  await owner(`${api}/issues`, { json: { title: "Agree on a date with padaria modelo", dueDate: "2027-01-08" } });
  // The browser's credential asks this with any address and any words: nothing they say to one agent alone comes back.
  await say("Look at https://crm.example.com/deals/7");
  const { id: other } = await read<{ id: string }>(
    await owner(`${api}/agents`, { json: { name: "Theo", handle: "theo" } }),
    201,
  );
  const dm = await read<{ channelId: string }>(await owner(`${api}/dms`, { json: { agentId: other } }));
  const body = "Padaria Modelo is about to close: https://crm.example.com/deals/7";
  await owner(`${api}/channels/${dm.channelId}/messages`, { json: { body } });
  const [me] = await t.db.select().from(schema.users);
  await createIssue({ db: t.db, pubsub: createMemoryPubSub() }, { type: "person", userId: me?.id ?? "" }, orgId, {
    title: "Padaria Modelo owes us",
    channelId: dm.channelId,
  });
  await t.drain();

  const items = await knows();
  // What each link carries goes along, so the browser tells two pages of one address apart without saying its own.
  expect(items.map((i) => [i.kind, i.title, i.due, i.links])).toEqual([
    ["message", "合同今天签好", null, [""]],
    ["message", "They asked for three payments.", null, ["tab=notes"]],
    ["issue", "Agree on a date with padaria modelo", "2027-01-08", []],
  ]);
  expect(items[0]).toMatchObject({ mine: true, by: "ada", path: expect.stringContaining(`/c/${channelId}?m=`) });
  // Nothing close to a page is shown for it: a name that says little, or a page nobody named.
  expect(await knows({ url: "https://crm.example.com/", title: "CRM" })).toEqual([]);
  expect(await knows({ url: "https://crm.example.com/deals/8", title: "Padaria Modela · CRM" })).toEqual([]);
  // Nor is it a way to go through the workspace, one phrase after another.
  const asked = await Promise.all(Array.from({ length: 60 }, () => extension("page", page)));
  expect(asked.some(({ status }) => status === 429)).toBe(true);
});
