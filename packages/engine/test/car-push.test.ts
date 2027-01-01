import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { createFakePushSender, createMemoryPresence } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { type ModelRequest, systemText } from "@agenteschat/providers";
import {
  addChannelMember,
  createChannel,
  createJobHandlers,
  drainOutbox,
  heardInCar,
  insertMessage,
  listDms,
  type NotificationKind,
  notify,
  openDm,
  PUSH_RELAY_LIMITS,
  postPersonMessage,
  registerPushDevice,
  removeChannelMember,
} from "../src";
import { ANDROID_READS_ALOUD_SINCE } from "../src/car-push";
import { addMember, type Fixture, setup } from "./fixtures";

/** What Android Auto reads of a push (ADR 0354): the phone's notification, with the message as a voice says it. */

setDefaultTimeout(30_000);

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

/** The owner, who uses the app in this language on an Android phone, and their conversation with @dev. */
async function driving(locale = "en", options: Parameters<typeof setup>[0] = {}) {
  f = await setup(options);
  await f.db.update(schema.users).set({ locale }).where(eq(schema.users.id, f.owner.id));
  await registerPushDevice(f.db, f.owner.id, {
    token: `android:${"a".repeat(140)}`,
    platform: "android",
    locale,
    appVersion: ANDROID_READS_ALOUD_SINCE,
  });
  const push = createFakePushSender();
  const presence = createMemoryPresence();
  const handlers = createJobHandlers({ ...f.jobDeps, push, presence });
  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  return {
    push,
    presence,
    drain: () => drainOutbox(f.db, handlers),
    says: (body: string, aloud: boolean) =>
      postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, dm.id, {
        body,
        clientId: crypto.randomUUID(),
        ...(aloud ? { meta: { aloud } } : {}),
      }),
    /** @dev writes this there, or in a channel, and it is told as `kind`; null: by a notice this one isn't. */
    hears: async (
      body: string,
      meta: Record<string, unknown> = {},
      kind: NotificationKind | null = "agent_reply",
      channelId = dm.id,
    ) => {
      const message = await insertMessage(f.db, {
        orgId: f.org.id,
        channelId,
        author: { type: "agent", agentId: f.agent.id, runId: null, hop: 1, stretchId: null },
        body,
        meta,
      });
      if (!kind) return;
      await notify(
        { db: f.db, pubsub: f.pubsub },
        {
          orgId: f.org.id,
          userIds: [f.owner.id],
          kind,
          groupKey: kind === "agent_reply" ? `agent_reply:${channelId}:top` : `${kind}:${message.id}`,
          actor: { type: "agent", id: f.agent.id },
          source: { channelId, ...(channelId === dm.id ? { dmId: dm.id } : {}), messageId: message.id },
          latest: { text: body },
        },
      );
    },
  };
}

test("the push says the message whole and as it is said; its line stays the lock screen's", async () => {
  const { push, hears, drain } = await driving("pt-BR");
  const report = `## Vendas\n\n**Subiram 12%** em dezembro. ${"A região Sul puxou o resultado. ".repeat(6)}\n\n| Região | Total |\n| --- | --- |\n| Sul | 40 |`;
  await hears(report);
  await drain();
  const [sent] = push.sent;
  expect(sent?.body.length).toBeLessThanOrEqual(180);
  const said = String(sent?.data.spoken);
  expect(said).toStartWith("Vendas.\nSubiram 12% em dezembro. A região Sul");
  expect(said).not.toMatch(/[*#|]/);
  // What can't be said is told, in the phone's language.
  expect(said.split("\n").at(-1)).toMatch(/tabela/);
});

test("only an Android app that reads it aloud is sent the message whole: any other gets its title and line", async () => {
  const { push, hears, drain } = await driving();
  const phone = (name: string, platform: "android" | "ios", appVersion: string | null) =>
    registerPushDevice(f.db, f.owner.id, {
      token: platform === "ios" ? name.repeat(64) : `android:${name.repeat(140)}`,
      platform,
      locale: "en",
      appVersion,
    });
  await phone("b", "android", "0.1.44");
  await phone("c", "android", null);
  await phone("d", "ios", ANDROID_READS_ALOUD_SINCE);
  await hears(`The build is green. ${"Every check passed on it. ".repeat(12)}`);
  await drain();
  expect(push.sent).toHaveLength(4);
  const whole = push.sent.filter((m) => "spoken" in m.data);
  expect(whole.map((m) => m.to)).toEqual([`android:${"a".repeat(140)}`]);
  for (const m of push.sent) expect(m.body).toStartWith("The build is green.");
});

test("a long answer in any script leaves room for the rest of the push", async () => {
  const { push, hears, drain } = await driving("ja");
  await hears("売上は先月より十二パーセント増えました。".repeat(80));
  await drain();
  const [sent] = push.sent;
  expect(String(sent?.data.spoken).length).toBeGreaterThan(250);
  expect(Buffer.byteLength(JSON.stringify(sent?.data))).toBeLessThan(PUSH_RELAY_LIMITS.dataBytes);
});

test("no word of a confidential message, nor of one the server wrote, travels in it", async () => {
  const { push, hears, drain } = await driving();
  await hears("The salary is 9,000.", { confidential: true }, "mention");
  await hears("The computer restarted.", { brainInterrupted: { text: "" } }, "mention");
  await drain();
  expect(push.sent).toHaveLength(2);
  for (const sent of push.sent) expect(sent.data.spoken).toBeUndefined();
});

test("asked from the car, every answer wakes the phone at once, whatever is open on a desk", async () => {
  const { push, presence, says, hears, drain } = await driving("en", {
    reply: () => ({ chunks: ["NO_REPLY"] }),
  });
  await presence.connect(f.org.id, f.owner.id, "a-desk");
  // Typed at that desk: the first answer waits for them to read it there, and the next one adds nothing.
  await says("How did we do in December?", false);
  await drain();
  await hears("Sales went up 12%.");
  await hears("The South did best.");
  await drain();
  expect(push.sent).toHaveLength(0);

  await says("And in January?", true);
  await drain();
  await hears("Down 3%.");
  await hears("It was the holidays.");
  await drain();
  // Each its own words, though the row they share had the newest by the time both went.
  expect(push.sent.map((m) => [m.data.spoken, m.body, m.priority]).sort()).toEqual([
    ["Down 3%.", "Down 3%.", "high"],
    ["It was the holidays.", "It was the holidays.", "high"],
  ]);
});

test("heard in the car, a conversation is read that far: what the agent answered meanwhile is told next", async () => {
  const { push, hears, drain } = await driving();
  // Each push as the phone has it, once it was read aloud there.
  const heard = async () => {
    const data: Record<string, unknown> = push.sent.at(-1)?.data ?? {};
    await heardInCar({ db: f.db, pubsub: f.pubsub }, f.owner.id, {
      orgId: f.org.id,
      notificationId: String(data.notificationId),
      messageId: String(data.messageId),
    });
    await drain();
  };
  const unread = async () => (await listDms(f.db, f.owner.id, f.org.id))[0]?.unread;
  await hears("I'm on it.");
  await drain();
  // A phone is told of the first alone: one notice stands for all of them until it is read.
  await hears("Found **three** problems.");
  // A request has to be seen: its card is never among what is told.
  await hears("Deploy to production?", { approvalId: crypto.randomUUID() }, null);
  await hears("All fixed.");
  await drain();
  expect(push.sent.map((m) => m.data.spoken)).toEqual(["I'm on it."]);

  await heard();
  expect(push.sent.map((m) => m.data.spoken)).toEqual(["I'm on it.", "Found three problems.\nAll fixed."]);
  expect(push.sent.at(-1)).toMatchObject({ body: "All fixed.", priority: "high" });
  expect(await unread()).toBe(4);

  await heard();
  expect(push.sent).toHaveLength(2);
  expect(await unread()).toBe(0);
});

test("whoever left a private channel hears nothing more of it, not even what was on its way", async () => {
  const { push, hears, drain } = await driving();
  const marina = await addMember(f.db, f.org.id, "member", "Marina");
  const { id } = await createChannel(f.db, marina.id, f.org.id, { name: "pay", visibility: "private" });
  await addChannelMember(f.db, marina.id, f.org.id, id, { userId: f.owner.id });
  await hears("The new salaries are in.", {}, "agent_reply", id);
  await drain();
  await hears("Nina's is 9,000.", {}, "agent_reply", id);
  await hears("Otto, look at Bento's.", {}, "mention", id);
  await removeChannelMember(f.db, f.owner.id, f.org.id, id, { userId: f.owner.id });
  const [first] = push.sent;
  await heardInCar({ db: f.db, pubsub: f.pubsub }, f.owner.id, {
    orgId: f.org.id,
    notificationId: String(first?.data.notificationId),
    messageId: String(first?.data.messageId),
  });
  await drain();
  expect(push.sent.map((m) => m.data.spoken)).toEqual(["The new salaries are in."]);
});

test("what a colleague wrote while their first message was read aloud stays unread", async () => {
  const { push, drain } = await driving();
  const colleague = await addMember(f.db, f.org.id, "member", "Marina");
  const { id } = await openDm(f.db, colleague.id, f.org.id, { userId: f.owner.id });
  const writes = (body: string) =>
    postPersonMessage({ db: f.db, pubsub: f.pubsub }, colleague.id, f.org.id, id, { body, clientId: body });
  await writes("Hi!");
  await drain();
  await writes("Can you send me the contract?");
  await drain();
  const [first] = push.sent;
  await heardInCar({ db: f.db, pubsub: f.pubsub }, f.owner.id, {
    orgId: f.org.id,
    notificationId: String(first?.data.notificationId),
    messageId: String(first?.data.messageId),
  });
  const dms = await listDms(f.db, f.owner.id, f.org.id);
  expect(dms.find((dm) => dm.channelId === id)?.unread).toBe(1);
  // Each of those has a push of its own already.
  await drain();
  expect(push.sent.map((m) => m.data.spoken)).toEqual(["Hi!", "Can you send me the contract?"]);
});

test("the agent is told its reply is heard, only for what was said that way", async () => {
  const { says, drain } = await driving("en", { sayNow: true });
  await says("How is the release?", true);
  await drain();
  await says("And now, from my desk?", false);
  await drain();
  const [heard = "", sitting = ""] = f.provider.calls.map((c) => systemText((c.request as ModelRequest).system));
  const heading = "# Your reply is heard, not read";
  expect(heard).toContain(heading);
  expect(sitting).not.toContain(heading);
});

test("a question comes with its options, as the car asks it", async () => {
  const ask = {
    name: "ask_user",
    input: {
      why: "I need your answer before I go on: it decides where this goes.",
      question: "Which **environment**?",
      choices: ["staging", "production"],
    },
  };
  const { push, says, drain } = await driving("en", {
    askUser: true,
    reply: (req: ModelRequest) =>
      JSON.stringify(req.messages.at(-1)?.content).includes("tool_result")
        ? { chunks: ["Deploying."] }
        : { chunks: [], toolUses: [ask] },
  });
  await says("Deploy it", true);
  await drain();
  expect(push.sent.map((m) => m.data.spoken)).toEqual(["Which environment? The options are: staging; production."]);
});

test("what no words answer is said to whoever asked from the car, and to nobody else", async () => {
  const { push, says, hears, drain } = await driving("pt-BR", { reply: () => ({ chunks: ["NO_REPLY"] }) });
  const told = async () => {
    await drain();
    return Object.fromEntries(push.sent.splice(0).map((m) => [m.data.kind, m.data.spoken]));
  };
  await says("Publica a campanha", false);
  await hears("Enviar para 40 mil contatos", {}, "approval");
  await hears("O provedor não respondeu", {}, "run_failed");
  expect(await told()).toStrictEqual({ approval: undefined, run_failed: undefined });

  await says("Publica a campanha", true);
  await hears("Enviar para 40 mil contatos", {}, "approval");
  await hears("A senha do site", {}, "secret_request");
  await hears("O provedor não respondeu", {}, "run_failed");
  // Who, and that it waits in the chat: never what is asked, which has to be seen.
  const { name } = f.agent;
  expect(await told()).toEqual({
    approval: `${name} precisa de uma aprovação que você tem que ler antes. Ela espera por você na conversa.`,
    secret_request: `${name} precisa de outra coisa sua. O pedido espera por você na conversa.`,
    run_failed: `${name} não conseguiu responder. Tente de novo.`,
  });
});
