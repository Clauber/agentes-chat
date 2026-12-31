import { beforeEach, describe, expect, test } from "bun:test";
import { type ApiClient, ApiError } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import type { SharedFile } from "../../src/features/share/inbox";
import { message, openChat } from "../chat";
import {
  ADA_ID,
  asked,
  type FakeState,
  ORG_ID,
  phone,
  press,
  pressable,
  seedState,
  show,
  toPress,
  type,
  until,
  words,
} from "../render";

const { ShareScreen } = await import("../../src/features/share/ShareScreen");
const { clearShare, receiveShare } = await import("../../src/features/share/inbox");

const JOAO = "u-joao";
const at = (minute: number) => new Date(Date.UTC(2026, 0, 5, 10, minute)).toISOString();
/** João wrote last, then Ada; nobody has written to Atlas or Bia yet. */
function talked(over: Partial<FakeState> = {}): FakeState {
  const state = seedState(over);
  const [, joao] = state.members;
  state.members.push({ ...(joao as (typeof state.members)[number]), userId: "u-bia", name: "Bia", handle: "bia" });
  state.dms = [
    { channelId: "dm-ada", with: { type: "agent", id: ADA_ID, name: "Ada", handle: "ada" } },
    { channelId: "dm-joao", with: { type: "person", id: JOAO, name: "João", handle: "joao" } },
  ];
  state.messages = [
    message({ id: "a", channelId: "dm-ada", body: "ok", createdAt: at(1) }),
    message({ id: "j", channelId: "dm-joao", body: "ok", createdAt: at(2) }),
  ];
  return state;
}
const LINK = { files: [] as SharedFile[], text: "https://example.com/menu" as string | null };
const share = async (
  state: FakeState,
  server?: (api: ApiClient) => void,
  to: { orgId: string; id: string } | null = null,
  what = LINK,
) => {
  receiveShare({ ...what, at: Date.now(), to });
  await show(<ShareScreen />, { state, ...(server ? { server } : {}) });
  await until(() => expect(pressable(/^Bia/)).not.toBeNull());
};
const bodies = (state: FakeState) =>
  asked(state, "chat.post").map((args) => (args as [string, string, { body: string }])[2].body);

describe("sharing from another app", () => {
  beforeEach(() => clearShare());

  test("offers people and agents, the latest talked to first, and finds either by name", async () => {
    await share(talked());
    const shown = words();
    const places = ["João", "Ada", "Atlas", "Bia"].map((name) => shown.indexOf(name));
    expect(places.every((p) => p >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    await type("Person, agent or channel", "joao");
    expect(pressable(/^João/)).not.toBeNull();
    expect(pressable(/^Ada/)).toBeNull();
    await type("Person, agent or channel", "atl");
    expect(pressable(/^Atlas/)).not.toBeNull();
    await type("Person, agent or channel", "nobody");
    expect(words()).toContain("nobody");
    expect(pressable(/^João/)).toBeNull();
  });

  test("someone I blocked isn't there, whether we talked or not", async () => {
    const state = talked({ personBlocks: [JOAO] });
    // A server that keeps blocks says so with this one.
    if (state.me) state.me.user = { ...state.me.user, aiSharing: true };
    await share(state);
    await until(() => expect(pressable(/^João/)).toBeNull());
    expect(pressable(/^Ada/)).not.toBeNull();
  });

  test("to someone never written to: a direct conversation opens and one message goes, after a failure too", async () => {
    let refuses = true;
    const state = talked();
    await share(state, (api) => {
      const { open } = api.dms;
      api.dms.open = async (orgId, target) => {
        if (refuses) throw new ApiError(503, "unavailable", "no");
        return open(orgId, target);
      };
    });
    await press(/^Bia/);
    await press("Send to Bia");
    await until(() => expect(toPress("Send to Bia").getAttribute("aria-disabled")).not.toBe("true"));
    expect(state.dms).toHaveLength(2);
    refuses = false;
    // Tapped twice in a hurry.
    const button = toPress("Send to Bia");
    await act(async () => {
      button.click();
      button.click();
    });
    await until(() => expect(phone.opened.some((to) => String(to).includes("/chat/"))).toBe(true));
    expect(asked(state, "dms.open")).toEqual([[ORG_ID, { userId: "u-bia" }]]);
    const made = state.dms.at(-1);
    expect(made?.with.id).toBe("u-bia");
    await openChat({ state, channelId: made?.channelId ?? "" });
    await until(() => expect(bodies(state)).toEqual(["https://example.com/menu"]));
    // Seen again, it isn't sent again.
    await openChat({ state, channelId: made?.channelId ?? "" });
    expect(bodies(state)).toHaveLength(1);
  });

  test("a photo, a video and a document go to a person in one message", async () => {
    const state = talked();
    const files = [
      { uri: "file:///beach.jpg", name: "beach.jpg", type: "image/jpeg" },
      { uri: "file:///waves.mp4", name: "waves.mp4", type: "video/mp4" },
      { uri: "file:///trip.pdf", name: "trip.pdf", type: "application/pdf" },
    ];
    await share(state, undefined, null, { files, text: null });
    await press(/^João/);
    await press("Send to João");
    await until(() => expect(phone.opened.some((to) => String(to).includes("/chat/"))).toBe(true));
    await openChat({ state, channelId: "dm-joao", keepFiles: true });
    await until(() => expect(asked(state, "chat.post")).toHaveLength(1));
    const [, channel, sent] = asked(state, "chat.post")[0] as [string, string, { attachments: string[] }];
    expect(channel).toBe("dm-joao");
    expect(sent.attachments).toHaveLength(3);
  });

  test("a person picked in the system's own sheet is already chosen", async () => {
    await share(talked(), undefined, { orgId: ORG_ID, id: JOAO });
    await until(() => expect(pressable("Send to João")).not.toBeNull());
  });
});
