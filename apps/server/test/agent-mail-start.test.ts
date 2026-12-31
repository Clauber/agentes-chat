import { afterEach, expect, test } from "bun:test";
import { createFakeMillionSend, createMemoryBlobStore } from "@agenteschat/adapters";
import { loadConfig } from "@agenteschat/config";
import { agentMailFor, ownDomainAllowed, setAgentMailServer, signaturesOn } from "@agenteschat/engine";
import { startAgentMail } from "../src/agent-mail";

afterEach(() => setAgentMailServer(null));

const [ONE, OTHER] = ["0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b", "7eeb9517-aed7-40d7-ad65-500be42ed147"];

/** What each of the two workspaces has once the server started with these settings. */
const started = (env: Record<string, string>, adapter = true) => {
  const config = loadConfig({
    DATABASE_URL: "postgres://u:p@localhost:5432/db",
    AGENTES_SECRET: "x".repeat(48),
    AGENT_MAIL_API_KEY: "test-key-not-real",
    AGENT_MAIL_API_URL: "https://mail.example.com",
    AGENT_MAIL_WEBHOOK_SECRET: "test-secret-not-real",
    AGENT_MAIL_DOMAIN: "agents.example.com",
    ...env,
  });
  const agentMail = adapter ? createFakeMillionSend({ domain: "agents.example.com" }).mail : null;
  startAgentMail(config, { agentMail, platformBlobs: createMemoryBlobStore() });
  const has = (on: (orgId: string) => unknown) => [ONE, OTHER].map((id) => Boolean(on(id)));
  return { email: has(agentMailFor), domain: has(ownDomainAllowed), signature: has(signaturesOn) };
};

test("each part of agents' email is for the workspaces its setting names: every one with *, none left out", () => {
  const [all, one, none] = [
    [true, true],
    [true, false],
    [false, false],
  ];
  expect(started({})).toEqual({ email: all, domain: none, signature: none });
  expect(started({ AGENT_MAIL_OWN_DOMAIN_ORGS: "*", AGENT_MAIL_SIGNATURE_ORGS: "*" })).toEqual({
    email: all,
    domain: all,
    signature: all,
  });
  expect(started({ AGENT_MAIL_OWN_DOMAIN_ORGS: ONE, AGENT_MAIL_SIGNATURE_ORGS: "*" })).toEqual({
    email: all,
    domain: one,
    signature: all,
  });
  expect(
    started({ AGENT_MAIL_ONLY_ORGS: ONE, AGENT_MAIL_OWN_DOMAIN_ORGS: "*", AGENT_MAIL_SIGNATURE_ORGS: "*" }),
  ).toEqual({ email: one, domain: one, signature: one });
  expect(started({ AGENT_MAIL_OWN_DOMAIN_ORGS: "*", AGENT_MAIL_SIGNATURE_ORGS: "*" }, false)).toEqual({
    email: none,
    domain: none,
    signature: none,
  });
});
