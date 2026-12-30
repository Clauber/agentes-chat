import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup } from "@testing-library/react";
import { ADA_ID, ATLAS_ID, createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, saidIn, settle } from "./render";

/** Joining a channel says so (ADR 0090): one quiet pill for everyone, with the newcomer's face. */

afterEach(() => cleanup());

const line = (
  id: string,
  kind: "joined" | "left",
  author: { type: "agent" | "person"; id: string },
  refs: Record<string, string>,
  secondsAgo: number,
) => ({
  id,
  channelId: ENG_ID,
  threadId: null,
  author,
  body: "Written for the agents, never shown",
  mentionedAgentIds: [],
  agentRunId: null,
  meta: { notice: { kind, text: "Written for the agents, never shown", refs } },
  createdAt: new Date(Date.now() - secondsAgo * 1000).toISOString(),
});

test("who joined, who added them and who left are lines in the reader's words, the newcomer waving as it arrives", async () => {
  const state = seedState();
  state.messages.push(
    line(
      "m-two",
      "joined",
      { type: "agent", id: ADA_ID },
      { members: `agent:${ADA_ID},agent:${ATLAS_ID}`, by: "u-joao" },
      600,
    ),
    line("m-self", "joined", { type: "person", id: "u-joao" }, { members: "person:u-joao" }, 300),
    line("m-left", "left", { type: "agent", id: ATLAS_ID }, { members: `agent:${ATLAS_ID}` }, 200),
    line("m-now", "joined", { type: "agent", id: ADA_ID }, { members: `agent:${ADA_ID}`, by: "u-joao" }, 1),
  );
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
  await settle(6);
  expect(document.body.textContent).not.toContain("Written for the agents");
  // The one just in waves (the kit's sticker), on its own line alone.
  const pill = (id: string) => document.querySelector(`[data-message-id="${id}"]`) as HTMLElement;
  const words = (id: string) => saidIn(pill(id).querySelector(".ac-eventpill__text"));
  expect(words("m-two")).toBe("João adicionou Ada e Atlas ao canal");
  expect(words("m-self")).toBe("João entrou no canal");
  expect(words("m-left")).toBe("Atlas saiu do canal");
  expect(words("m-now")).toBe("João adicionou Ada ao canal");
  // Whoever a line names, the one who added them too, has their face right before their name.
  const faced = [...pill("m-two").querySelectorAll(".ac-who > .ac-avatar + b")].map((b) => b.textContent);
  expect(faced).toEqual(["João", "Ada", "Atlas"]);
  expect(pill("m-now").querySelector(".ac-eventpill__mark canvas")).toBeTruthy();
  expect(pill("m-now").querySelector(".ac-eventpill__mark .ac-avatar")).toBeNull();
  expect(pill("m-two").querySelector(".ac-eventpill__mark canvas")).toBeNull();
  (globalThis as { geometrySnapshot?: () => void }).geometrySnapshot?.();
});
