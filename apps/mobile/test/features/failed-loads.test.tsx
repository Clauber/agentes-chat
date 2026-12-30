import { expect, test } from "bun:test";
import { type ApiClient, ApiError } from "@agenteschat/client";
import type { ReactNode } from "react";
import { fakeDashboardsOf, LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { ADA_ID, ENG_ID, GENERAL_ID, meWithRole, press, pressable, seedState, show, until, words } from "../render";

const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");
const { ConversationListScreen } = await import("../../src/features/chats/ConversationListScreen");
const { ThreadsScreen } = await import("../../src/features/chats/ThreadsScreen");
const { BoardScreen } = await import("../../src/features/dashboards/BoardScreen");
const { OrganizeScreen } = await import("../../src/features/dashboards/OrganizeScreen");
const { WidgetScreen } = await import("../../src/features/dashboards/WidgetScreen");
const { WidgetEditScreen } = await import("../../src/features/dashboards/WidgetEditScreen");
const { DriveScreen } = await import("../../src/features/drive/DriveScreen");
const { IssuesScreen } = await import("../../src/features/issues/IssuesScreen");
const { VoicePickScreen } = await import("../../src/features/calls/VoiceSection");
const { HowItLearns } = await import("../../src/features/memory/HowItLearns");
const { MemoryScreen } = await import("../../src/features/memory/MemoryScreen");
const { CalendarPlace } = await import("../../src/features/calendar/CalendarPlace");
const { SearchResults } = await import("../../src/features/search/SearchResults");
const { SectorScreen } = await import("../../src/features/team/SectorScreen");
const { TeamScreen } = await import("../../src/features/team/TeamScreen");
const { VaultAccessScreen } = await import("../../src/features/vault/VaultAccessScreen");
const { VaultConnectScreen } = await import("../../src/features/vault/VaultConnectScreen");
const { VaultConnectionScreen } = await import("../../src/features/vault/VaultConnectionScreen");
const { VaultItemScreen } = await import("../../src/features/vault/VaultItemScreen");
const { VaultScreen } = await import("../../src/features/vault/VaultScreen");
const { WikiHistoryScreen } = await import("../../src/features/wiki/WikiHistory");
const { WikiPageScreen } = await import("../../src/features/wiki/WikiPageScreen");
const { WikiScreen } = await import("../../src/features/wiki/WikiScreen");
const { WikiTrashScreen } = await import("../../src/features/wiki/WikiTrash");
const { WikiWriteScreen } = await import("../../src/features/wiki/WikiWrite");

const { AndroidSetupScreen } = await import("../../src/features/devices/AndroidSetupScreen");
const { ProxyScreen } = await import("../../src/features/devices/ProxySection");
const { ConnectorsScreen } = await import("../../src/features/connectors/ConnectorsScreen");
const { AppStoreScreen } = await import("../../src/features/connectors/AppStoreScreen");
const { InstallScreen } = await import("../../src/features/skills/InstallScreen");
const { IssueDescriptionScreen } = await import("../../src/features/issues/IssueDescriptionScreen");
const { ChatScreen } = await import("../../src/features/chat/ChatScreen");
const { ConversationSwitcher } = await import("../../src/features/chat/ConversationSwitcher");
const { FolderScreen } = await import("../../src/features/coding/FolderScreen");
const { PeopleScreen } = await import("../../src/features/coding/PeopleScreen");
const { ChannelWhoScreen } = await import("../../src/features/roles/ChannelsScreen");

/** Each screen, and what it reads that didn't answer. */
const SCREENS: [string, ReactNode, string][] = [
  ["a conversation", <ChatScreen key="" channelId={GENERAL_ID} />, "chat.messages"],
  ["what is connected", <ConnectorsScreen key="" />, "connectors.list"],
  ["the app store", <AppStoreScreen key="" />, "connectors.list"],
  [
    "what a link holds to install",
    <InstallScreen key="" source={{ from: "link", url: "https://github.com/acme/skills" }} />,
    "skills.import",
  ],
  ["the agents' proxy", <ProxyScreen key="" machineId={null} />, "agentProxies.list"],
  ["connecting this phone", <AndroidSetupScreen key="" />, "devices.list"],
  ["a task's description", <IssueDescriptionScreen key="" number={1} />, "issues.get"],
  ["changing conversation", <ConversationSwitcher key="" channelId="c1" onPick={() => {}} />, "chat.channels"],
  ["a coding session's folder", <FolderScreen key="" sessionId="s1" dir="src" />, "code.get"],
  ["who is in a coding session", <PeopleScreen key="" sessionId="s1" />, "code.get"],
  ["Inbox", <ActivityScreen key="" />, "notifications.list"],
  ["the conversations", <ConversationListScreen key="" />, "chat.channels"],
  ["the threads", <ThreadsScreen key="" />, "threads.list"],
  ["the team", <TeamScreen key="" />, "agentGroups.list"],
  ["a department", <SectorScreen key="" id="g1" />, "agentGroups.list"],
  ["tasks", <IssuesScreen key="" />, "issues.list"],
  ["the calendar", <CalendarPlace key="" first="agenda" />, "calendar.range"],
  ["routines", <CalendarPlace key="" first="routines" />, "routines.list"],
  ["Drive", <DriveScreen key="" />, "artifacts.page"],
  ["the wiki", <WikiScreen key="" />, "wiki.tree"],
  ["a wiki page", <WikiPageScreen key="" slug="deploy" />, "wiki.get"],
  ["what was changed in a wiki page", <WikiHistoryScreen key="" slug="deploy" />, "wiki.history"],
  ["a wiki page to write in", <WikiWriteScreen key="" slug="deploy" />, "wiki.get"],
  ["the wiki's trash", <WikiTrashScreen key="" />, "wiki.trash"],
  ["the voices of an agent", <VoicePickScreen key="" agentId={ADA_ID} />, "calls.voices"],
  ["the memory", <MemoryScreen key="" />, "memory.listAll"],
  ["a board", <BoardScreen key="" id="b1" />, "dashboards.get"],
  ["a board's order", <OrganizeScreen key="" id="b1" />, "dashboards.get"],
  ["a widget", <WidgetScreen key="" id="w1" />, "dashboards.widget"],
  ["a widget's form", <WidgetEditScreen key="" id="w1" />, "dashboards.widget"],
  ["the Vault", <VaultScreen key="" />, "vault.overview"],
  ["a Vault item", <VaultItemScreen key="" id="i1" />, "vault.item"],
  ["who uses a Vault item", <VaultAccessScreen key="" itemId="i1" />, "vault.item"],
  ["an app connected to the Vault", <VaultConnectionScreen key="" id="c1" />, "vault.overview"],
  [
    "connecting an app to the Vault",
    <VaultConnectScreen key="" kind="onepassword" connectionId="c1" />,
    "vault.overview",
  ],
];

test.each(SCREENS)(
  "%s that didn't load says so, never as an empty one, and Try again asks again",
  async (_, ui, read) => {
    const [area, method] = read.split(".") as [keyof ApiClient, string];
    let asked = 0;
    const down = async () => {
      asked++;
      throw new ApiError(500, "internal", "Down");
    };
    // `addAgent`: the phone's own calls, not the web's fake.
    const own = area === "calls" ? { addAgent: down } : {};
    await show(ui, { server: (api) => Object.assign(api, { [area]: { ...api[area], ...own, [method]: down } }) });
    expect(words()).toContain("Couldn't load this");
    const before = asked;
    await press("Try again");
    expect(asked).toBeGreaterThan(before);
  },
);

/** Each screen fed by several reads, the one that didn't answer, what the others brought, and who looks (an owner). */
const PARTS: [string, ReactNode, string, string, string[]?][] = [
  ["what is connected", <ConnectorsScreen key="" />, "customConnectors.list", "GitHub"],
  ["the app store", <AppStoreScreen key="" />, "customConnectors.list", "Development"],
  ["a computer's proxy", <ProxyScreen key="" machineId="m1" />, "machines.list", "socks5://proxy.example.com:1080", []],
  ["the team", <TeamScreen key="" />, "chat.channels", "Atlas"],
  ["how the right hand learns", <HowItLearns key="" agentId={LODI_ID} />, "orgs.teamWeek", "Learns in this workspace"],
  [
    "who sees a channel",
    <ChannelWhoScreen key="" roleId="role-everyone" channelId={ENG_ID} />,
    "chat.members",
    "Everyone",
  ],
];

test.each(PARTS)(
  "one read of %s that fails leaves what the others brought",
  async (...[, ui, read, brought, permissions]) => {
    const [area, method] = read.split(".") as [keyof ApiClient, string];
    const state = seedState();
    withRightHand(state);
    if (permissions) meWithRole(state, permissions);
    await show(ui, {
      state,
      server: (api) => {
        const workspace = { label: "socks5://proxy.example.com:1080", hasAuth: true };
        Object.assign(api, { agentProxies: { list: async () => ({ workspace, computers: {} }) } });
        const down = async () => {
          throw new ApiError(500, "internal", "Down");
        };
        Object.assign(api, { [area]: { ...api[area], [method]: down } });
      },
    });
    expect(words()).toContain(brought);
    expect(words()).toContain("Couldn't load this");
  },
);

test("sharing a board without the roles says they didn't load, under who else may see it", async () => {
  await show(<BoardScreen id="b1" />, {
    server: (api) => {
      fakeDashboardsOf.get(api)?.addBoard({ id: "b1", title: "Sales" });
      api.roles.list = async () => {
        throw new ApiError(500, "internal", "Down");
      };
    },
  });
  await press("More");
  await press("Share");
  expect(words()).toContain("Everyone in the workspace");
  expect(words()).toContain("Couldn't load this");
});

test.each([403, 404])(
  "a load answered %i isn't offered to be tried again: it would get the same answer",
  async (status) => {
    await show(<VaultScreen />, {
      server: (api) => {
        const overview = async () => {
          throw new ApiError(status, "refused", "Refused");
        };
        Object.assign(api, { vault: { ...api.vault, overview } });
      },
    });
    expect(words()).toContain("Couldn't load this");
    expect(pressable("Try again")).toBeNull();
  },
);

test("a search that failed says so, never that nothing was found, and Try again asks again", async () => {
  let down = true;
  await show(<SearchResults q="zebra" onClear={() => {}} />, {
    server: (api) => {
      const query = api.search.query;
      api.search.query = async (...input) => {
        if (down) throw new ApiError(500, "internal", "Down");
        return query(...input);
      };
    },
  });
  await until(() => expect(words()).toContain("Couldn't load this"));
  expect(words()).not.toContain("Nothing found for");
  down = false;
  await press("Try again");
  expect(words()).toContain("Nothing found for “zebra”.");
});
