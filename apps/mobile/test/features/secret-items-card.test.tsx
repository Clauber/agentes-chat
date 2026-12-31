import { expect, test } from "bun:test";
import type { SecretRequest, SecretRequestItem } from "@agenteschat/client";
import { ADA_ID, asked, controls, GENERAL_ID, press, show, until, words } from "../render";

const { SecretCard } = await import("../../src/features/chat/SecretCard");
const { SecretItemsCard } = await import("../../src/features/chat/SecretItemsCard");

const key = (name: string): SecretRequestItem => ({
  name,
  kind: "key",
  label: name,
  site: null,
  username: null,
  purpose: `For ${name}`,
  help: null,
  state: null,
});

const REQUEST: SecretRequest = {
  id: "s1",
  agentId: ADA_ID,
  channelId: GENERAL_ID,
  threadId: null,
  messageId: "m1",
  requestedForUserId: "u-walter",
  name: "keys",
  purpose: "To publish",
  target: { kind: "env" },
  machineId: null,
  publicKey: null,
  status: "pending",
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  deliveredAt: null,
  removed: false,
};
const ITEMS = [{ ...key("First key"), state: "skipped" as const }, key("Second key")];

test("a card that asks for several keys has the web's actions in the web's order", async () => {
  await show(<SecretItemsCard request={{ ...REQUEST, items: ITEMS }} />);
  await until(() => expect(words()).toContain("2 of 2"));
  expect(controls().filter((c) => c !== "Second key")).toEqual(["Save", "Skip", "Back", "Stop here"]);
  await press("Back");
  expect(words()).toContain("1 of 2");
  expect(controls()).toEqual(["Next", "Stop here"]);
});

test("one that ran out of time is asked again, once, by who it was for and only while no newer one took its place", async () => {
  const over: SecretRequest = { ...REQUEST, status: "expired", expiresAt: "2026-10-01T00:00:00Z" };
  for (const Card of [SecretCard, SecretItemsCard]) {
    const { state } = await show(<Card request={{ ...over, ...(Card === SecretItemsCard ? { items: ITEMS } : {}) }} />);
    await press("Ask again");
    await until(() => expect(asked(state, "chat.post")).toHaveLength(1));
    expect(JSON.stringify(asked(state, "chat.post"))).toContain("expired before I answered. Ask me for it again.");
    expect(controls()).not.toContain("Ask again");
  }
  for (const not of [{ requestedForUserId: "u-joao" }, { supersededBy: "s2" }, { status: "declined" as const }]) {
    await show(<SecretCard request={{ ...over, ...not }} />);
    expect(controls()).not.toContain("Ask again");
    await show(<SecretItemsCard request={{ ...over, ...not, items: ITEMS }} />);
    expect(controls()).not.toContain("Ask again");
  }
});
