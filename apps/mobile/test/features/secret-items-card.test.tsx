import { expect, test } from "bun:test";
import type { SecretRequest, SecretRequestItem } from "@agenteschat/client";
import { ADA_ID, controls, press, show, until, words } from "../render";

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

test("a card that asks for several keys has the web's actions in the web's order", async () => {
  const request: SecretRequest = {
    id: "s1",
    agentId: ADA_ID,
    channelId: "c1",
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
    items: [{ ...key("First key"), state: "skipped" }, key("Second key")],
  };
  await show(<SecretItemsCard request={request} />);
  await until(() => expect(words()).toContain("2 of 2"));
  expect(controls().filter((c) => c !== "Second key")).toEqual(["Save", "Skip", "Back", "Stop here"]);
  await press("Back");
  expect(words()).toContain("1 of 2");
  expect(controls()).toEqual(["Next", "Stop here"]);
});
