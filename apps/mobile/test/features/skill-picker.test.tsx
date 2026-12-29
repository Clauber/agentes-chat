import { expect, test } from "bun:test";
import type { AgentSkill } from "@agenteschat/client";
import { act } from "react";
import { GENERAL_ID, seedDm } from "../../../web/test/fake-api";
import { draft, openChat, pass } from "../chat";
import { ADA_ID, controls, field, press, seedState, settle, show, type } from "../render";

const { Composer } = await import("../../src/ui/Composer");
const { insertRef, refQuery } = await import("../../src/features/chat/mentions");
const { SkillPicker } = await import("../../src/features/chat/SkillPicker");

const skill = (id: string, name: string, over: Partial<AgentSkill> = {}) =>
  ({
    id,
    name,
    title: null,
    summary: `What ${id} does`,
    description: "",
    ownerUserId: null,
    enabled: true,
    ...over,
  }) as AgentSkill;

test('"/" lists the skills the agent can use for me, and a tap starts the message with a request to use one', async () => {
  const listed = () => controls().filter((name) => name.startsWith("/"));
  await show(
    <Composer
      placeholder="Message"
      onSend={() => undefined}
      mentionAt={refQuery}
      insertMention={insertRef}
      mention={({ query, pick }) => <SkillPicker query={query} agentId={ADA_ID} prefix="@ada " pick={pick} />}
    />,
    {
      server: (api) => {
        api.skills.forAgent = async () => [
          skill("team", "notes"),
          skill("mine", "notes", { ownerUserId: "u-walter", title: "My notes" }),
          skill("report", "report"),
          skill("off", "not-on", { enabled: false }),
          skill("other", "not-mine", { ownerUserId: "u-joao" }),
        ];
      },
    },
  );
  await act(async () => field("Message").focus());
  await type("Message", "/");
  await settle();
  expect(listed()).toEqual(["/notes, What mine does", "/report, What report does"]);
  await type("Message", "/no");
  expect(listed()).toEqual(["/notes, What mine does"]);
  await press("/notes");
  expect(field("Message").value).toBe("@ada use the skill “My notes” to ");
  expect(listed()).toEqual([]);
  // Only while the word is the whole message: a path or a sentence opens nothing.
  expect(refQuery("see /notes", 10)).toBeNull();
  expect(refQuery("/notes now", 10)).toBeNull();
});

test("a conversation lists the skills of the one agent spoken to in it, and none where that is nobody or several", async () => {
  const state = seedState();
  const dm = seedDm(state, { type: "agent", id: ADA_ID });
  const slash = async (channelId?: string) => {
    await openChat({
      state,
      ...(channelId ? { channelId } : {}),
      server: (api) => {
        api.skills.forAgent = async () => [skill("report", "report")];
      },
    });
    await act(async () => field(/^Message/).focus());
    await type(/^Message/, "/rep");
    await pass();
    return controls().filter((name) => name.startsWith("/"));
  };
  expect(await slash(GENERAL_ID)).toEqual([]);
  expect(await slash()).toEqual([]);
  expect(await slash(dm)).toEqual(["/report, What report does"]);
  await press("/report");
  expect(draft()).toBe("use the skill “report” to ");
  // One agent in the channel: the request names them.
  state.channelMembers[GENERAL_ID]?.push({ type: "agent", id: ADA_ID });
  expect(await slash(GENERAL_ID)).toHaveLength(1);
  await press("/report");
  expect(draft()).toBe("@ada use the skill “report” to ");
});
