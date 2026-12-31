import { describe, expect, test } from "bun:test";
import type { Connection } from "@agenteschat/client";
import { ADA_ID, controls, meWithRole, press, seedState, show, until, words } from "../render";

const { AppOnlyRepos } = await import("../../src/features/connectors/AppOnlyRepos");
const { ConnectFormScreen } = await import("../../src/features/connectors/ConnectForm");
const { ConnectionScreen } = await import("../../src/features/connectors/ConnectionScreen");
const { EventWebhookSetup } = await import("../../src/features/routines/EventWebhookSetup");
const { MergeReposScreen } = await import("../../src/features/agents/MergeReposSection");
const { WikiGitConnectScreen } = await import("../../src/features/wiki/git/WikiGitConnect");

/** The workspace with its GitHub connected this way. */
const github = (over: Partial<ReturnType<typeof seedState>["connections"][number]>) => {
  const state = seedState();
  state.connections = state.connections.map((c) => ({ ...c, ...over }));
  return state;
};
const APP = { authType: "github_app" as never, accountLabel: null };

describe("connecting GitHub again", () => {
  test("a sign-in to renew names the account it replaces, when it is known", async () => {
    await show(<ConnectionScreen id="conn-gh" />, { state: github({ status: "needs_reconnect" as never }) });
    expect(words()).toContain("Replaces the sign-in of");
    await show(<ConnectionScreen id="conn-gh" />, {
      state: github({ status: "needs_reconnect" as never, accountLabel: null }),
    });
    expect(words()).toContain("Replaces the current sign-in.");
  });

  test("the form that signs in again says it before the key is typed, and a first connection has nothing to say", async () => {
    await show(<ConnectFormScreen params={{ id: "conn-gh", mode: "reconnect" }} />, { state: github({}) });
    expect(words()).toMatch(/Replaces the sign-in of .*acme/);
    await show(<ConnectFormScreen params={{ def: "sentry" }} />);
    expect(words()).not.toContain("Replaces");
  });

  test("through the app alone nothing is replaced", async () => {
    await show(<ConnectionScreen id="conn-gh" />, { state: github(APP) });
    expect(words()).not.toContain("Replaces the");
  });
});

describe("why some repositories are missing", () => {
  test("a list through the app alone says so, with an account to connect for who manages apps", async () => {
    const state = github(APP);
    await show(<MergeReposScreen agentId={ADA_ID} />, { state });
    expect(words()).toContain("only repositories where the agentes.chat app is installed show here");
    expect(controls()).toContain("Connect a GitHub account");
    meWithRole(state, []);
    await show(<AppOnlyRepos />, { state });
    expect(words()).toContain("ask whoever manages apps");
    expect(controls()).toEqual([]);
  });

  test("GitHub's webhook steps say it under their repositories too", async () => {
    await show(<EventWebhookSetup provider="github" />, { state: github(APP) });
    await until(() => expect(words()).toContain("only repositories where the agentes.chat app is installed show here"));
  });

  test("the wiki's sync says it where a repository is picked, and not for another host's", async () => {
    await show(<WikiGitConnectScreen />, { state: github(APP) });
    await until(() => expect(words()).toContain("only repositories where the agentes.chat app is installed show here"));
    expect(controls()).toContain("Connect a GitHub account");
    const state = github(APP);
    state.connections.push({
      ...(state.connections[0] as Connection),
      id: "conn-gl",
      connector: "gitlab",
      label: "GitLab",
      authType: "oauth2",
    });
    await show(<WikiGitConnectScreen />, { state });
    await press(/^Git account/);
    await press("GitLab");
    expect(words()).not.toContain("only repositories where");
  });

  test("with an account connected there is nothing to say", async () => {
    await show(<AppOnlyRepos />, { state: github({}) });
    expect(words()).not.toContain("From GitHub");
  });
});
