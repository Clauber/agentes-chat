import type { ApiClient, SkillDetail } from "@agenteschat/client";
import { type FakeState, meWithRole, NOW } from "../../web/test/fake-api";
import { onlyTheApp } from "./files";

/** A team skill that just came in from GitHub and that no agent knows. */
export function skillJustInstalled(api: ApiClient) {
  const at = NOW.toISOString();
  let skill: SkillDetail = {
    id: "skill-new",
    name: "release-notes",
    title: "Release notes",
    description: "Turns the merged changes of a release into notes people can read.",
    version: 1,
    source: "url",
    sourceUrl: "https://github.com/acme/skills/tree/main/release-notes",
    defaultForNewAgents: false,
    metadata: {},
    body: "# Release notes\n\n1. Read what was merged since the last release.\n2. Say what changes for people, the biggest first.\n3. Leave out what nobody would notice.",
    files: [{ path: "SKILL.md", size: 190, mime: "text/markdown", status: "stored" }],
    agentIds: [],
    weekUses: 0,
    createdAt: at,
    updatedAt: at,
  };
  const { list, get, setForAgent } = api.skills;
  api.skills.list = async (...args) => [skill, ...(await list(...args))];
  api.skills.get = async (orgId, id) => (id === skill.id ? skill : get(orgId, id));
  api.skills.setForAgent = async (orgId, agentId, changes) => {
    const change = changes.find((c) => c.skillId === skill.id);
    if (change) {
      const others = (skill.agentIds ?? []).filter((id) => id !== agentId);
      skill = { ...skill, agentIds: change.enabled ? [...others, agentId] : others };
    }
    return setForAgent(orgId, agentId, changes);
  };
}

/** GitHub through the agentes.chat app alone, with the repositories it is installed in. */
export function reposOfTheApp(state: FakeState) {
  onlyTheApp(state);
  const repositories = ["api", "site", "skills"].map((name) => ({
    fullName: `acme/${name}`,
    owner: "acme",
    name,
    private: name !== "skills",
    updatedAt: null,
  }));
  state.githubRepos = {
    connected: true,
    accounts: [{ login: "acme", type: "Organization", repositories }],
    truncated: false,
  };
}

/** The same, to someone who manages agents and not the workspace's apps. */
export function reposOfTheAppToAsk(state: FakeState) {
  reposOfTheApp(state);
  meWithRole(state, ["read", "post", "manage_agents"]);
}
