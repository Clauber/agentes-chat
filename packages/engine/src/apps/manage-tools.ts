import { z } from "zod";
import { listAgents } from "../agents";
import { listsAgentTo } from "../audience";
import { recordAudit } from "../audit";
import { listChannels } from "../channels";
import { ValidationError } from "../errors";
import { getMembership } from "../organizations";
import { listRoutines } from "../routines";
import { getSkillChange, openSkillChanges } from "../skill-changes";
import { skillFailure } from "../skill-check-result";
import { saveSkillText } from "../skill-library";
import {
  getSkill,
  listSkills,
  parseSkillMarkdown,
  SKILL_LIMITS,
  saveSkill,
  setAgentSkills,
  updateSkill,
  validateSkill,
} from "../skills";
import type { AppPrincipal } from "./grants";
import { type AppsToolDeps, cleanUntrusted, type RegisterTool } from "./tools";
import { appsUrls } from "./urls";
import { AGENT_REF, appWrites, asData, int, KEY, text } from "./writes";

/**
 * The tools an import needs (ADR 0119 addendum): an AI app moves the person's agents, instructions, skills, routines
 * and memories here. Behind `manage`, each through the engine call the web app makes, so every permission is the
 * person's own; each creation is audited with the app's name, rate-limited, keyed for retries and told to the person.
 */

export const APP_MANAGE_TOOL_NAMES = ["import_summary", "list_skills", "create_skill", "update_skill"] as const;

export function registerManageTools(deps: AppsToolDeps, p: AppPrincipal, tool: RegisterTool) {
  const issuer = appsUrls(deps.publicUrl).issuer;
  const base = `${issuer}/org/${p.orgId}`;
  /** Text others wrote (a skill installed from a link, an agent's role): fenced by `toolResult` as content. */
  const fenced = (text: string | null | undefined, max: number) =>
    text ? { untrusted_text: cleanUntrusted(text, max).text } : null;

  /** What saving a skill takes; refused on a server with no storage for its files. */
  const skillDeps = () => {
    if (!deps.blobs) throw new ValidationError("This server has no storage for skills.");
    return { db: deps.db, blobs: deps.blobs, pubsub: deps.pubsub, context: deps.context };
  };

  const { allow, madeWith, made, agentByRef: resolveAgent } = appWrites(deps, p);

  tool(
    "import_summary",
    {
      scope: "manage",
      title: "What already exists",
      description:
        "Lists the agents, skills, routines and channels that already exist in this agentes.chat workspace, by name. The create tools return an item with the same name as existing: true and leave it unchanged.",
      input: z.object({}).strict(),
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
    },
    async () => {
      const [agents, skills, routines, channels, membership] = await Promise.all([
        listAgents(deps.db, p.userId, p.orgId),
        listSkills(deps.db, p.userId, p.orgId),
        listRoutines(deps.db, p.userId, p.orgId),
        listChannels(deps.db, p.userId, p.orgId),
        getMembership(deps.db, p.userId, p.orgId),
      ]);
      return {
        agents: agents
          .filter((a) => listsAgentTo(a, p.userId, membership))
          .map((a) => ({ id: a.id, name: a.name, handle: a.handle, role: fenced(a.role, 200) })),
        skills: skills.map((s) => ({ id: s.id, name: s.name })),
        routines: routines.map((r) => ({ id: r.id, name: r.name, agent_id: r.agentId })),
        channels: channels.map((c) => ({ id: c.id, name: c.name })),
      };
    },
  );

  tool(
    "list_skills",
    {
      scope: "read",
      title: "List skills",
      description:
        "Lists the skills installed in this agentes.chat workspace, with how many agents have each one on. With skill (an id or name), its whole text, version, files and waiting changes; with a change's id too, what it changes.",
      input: z.object({ skill: text(64, 1).optional(), change: text(64, 1).optional() }).strict(),
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
    },
    async (args) => {
      const skills = await listSkills(deps.db, p.userId, p.orgId);
      if (!args.skill)
        return {
          skills: skills.map((s) => ({
            id: s.id,
            name: s.name,
            description: fenced(s.description, 1024),
            agents_count: s.agentsCount,
          })),
        };
      const found = skills.find((s) => s.id === args.skill || s.name === args.skill?.trim().toLowerCase());
      if (!found) throw new ValidationError(`No skill "${args.skill}" in this workspace. list_skills lists them.`);
      if (args.change) {
        const { before, after, files, words, ...change } = await getSkillChange(
          skillDeps(),
          p.userId,
          p.orgId,
          args.change,
        );
        const shown = (t: { description: string; body: string }) => ({
          description: fenced(t.description, 1024),
          body: fenced(t.body, SKILL_LIMITS.bodyChars),
        });
        return {
          change: asData(change),
          asked: fenced(words, 2000),
          before: shown(before),
          after: shown(after),
          files: files.map((x) => ({
            path: x.path,
            runs: x.runs,
            before: fenced(x.before, 64_000),
            after: fenced(x.after, 64_000),
          })),
        };
      }
      const { body, description, ...rest } = await getSkill(deps.db, p.userId, p.orgId, found.id);
      const waiting = found.ownerUserId ? [] : await openSkillChanges(deps.db, p.userId, p.orgId, found.id);
      return {
        skill: asData(rest),
        description: fenced(description, 1024),
        body: fenced(body, SKILL_LIMITS.bodyChars),
        ...(waiting.length
          ? {
              waiting_changes: waiting.map((c) => ({
                id: c.id,
                status: c.status,
                by: c.by,
                may_decide: c.mayDecide,
                about: fenced(c.check?.why, 500),
                ...(c.check?.tests ? { tests: asData(c.check.tests) } : {}),
                ...(c.opinions.length ? { opinions: asData(c.opinions) } : {}),
              })),
            }
          : {}),
        url: `${base}/settings/skills`,
      };
    },
  );

  tool(
    "create_skill",
    {
      scope: "manage",
      title: "Create a skill",
      description:
        "Installs a skill from Markdown: a SKILL.md with name and description in its frontmatter, or plain Markdown with name and description given apart. The name is kebab-case. With agent, that agent gets the skill on. A skill with the same name comes back as existing: true, unchanged. Needs the permission to manage agents.",
      input: z
        .object({
          markdown: text(SKILL_LIMITS.bodyChars, 1).describe("SKILL.md, or the skill's Markdown body"),
          name: text(64).optional().describe("kebab-case name, when the Markdown has no frontmatter"),
          description: text(1024).optional().describe("When to use it, when the Markdown has no frontmatter"),
          agent: AGENT_REF.optional(),
          idempotency_key: KEY,
        })
        .strict(),
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false,
    },
    async (args) => {
      const parsed = args.markdown.trimStart().startsWith("---")
        ? parseSkillMarkdown(args.markdown)
        : { name: args.name?.trim() ?? "", description: args.description?.trim() ?? "", body: args.markdown.trim() };
      validateSkill(parsed);
      const agent = args.agent ? await resolveAgent(args.agent) : null;
      const skills = (await listSkills(deps.db, p.userId, p.orgId)).filter((s) => !s.ownerUserId);
      const keyed = await madeWith(args.idempotency_key, "skill");
      let skill: { id: string; name: string } | undefined =
        skills.find((s) => s.id === keyed) ?? skills.find((s) => s.name === parsed.name);
      const existing = !!skill;
      if (!skill) {
        const at = skillDeps();
        await allow();
        skill = await saveSkill(at, p.userId, p.orgId, {
          name: parsed.name,
          description: parsed.description,
          body: parsed.body,
          metadata: "metadata" in parsed ? parsed.metadata : {},
          source: "manual",
        });
        await made("skill", skill.id, skill.name, args.idempotency_key);
      }
      if (agent) await setAgentSkills(deps.db, p.userId, p.orgId, agent.id, [{ skillId: skill.id, enabled: true }]);
      return {
        id: skill.id,
        name: skill.name,
        existing,
        agent: agent ? { id: agent.id, name: agent.name } : null,
        url: `${base}/settings/skills`,
      };
    },
  );

  tool(
    "update_skill",
    {
      scope: "manage",
      title: "Change a skill",
      description:
        "Replaces the body, the description or both of a skill already installed in this workspace, as a new version. Its files stay. With version (from list_skills with skill), nothing is saved when the skill changed after it. When someone else is responsible for it, waiting: true means it is being checked or that person decides first, and failed says why it didn't pass its evaluation: fix that and send it again.",
      input: z
        .object({
          skill: text(64, 1).describe("The skill's id or name (from list_skills)"),
          body: z
            .string()
            .min(1)
            .max(SKILL_LIMITS.bodyChars)
            .optional()
            .describe("The skill's whole new Markdown body"),
          description: text(1024, 1).optional().describe("When to use it"),
          version: int(1, Number.MAX_SAFE_INTEGER).optional(),
        })
        .strict(),
      readOnly: false,
      destructive: true,
      idempotent: true,
      openWorld: false,
    },
    async (args) => {
      if (args.body === undefined && args.description === undefined)
        throw new ValidationError("Nothing to change: give body or description.");
      const found = (await listSkills(deps.db, p.userId, p.orgId)).find(
        (s) => s.id === args.skill || s.name === args.skill.trim().toLowerCase(),
      );
      if (!found) throw new ValidationError(`No skill "${args.skill}" in this workspace. list_skills lists them.`);
      const at = skillDeps();
      await allow();
      // With the version read, the editor's own save: refused when someone saved after it.
      const skill =
        args.version !== undefined
          ? await saveSkillText(at, p.userId, p.orgId, found.id, {
              body: args.body ?? (await getSkill(deps.db, p.userId, p.orgId, found.id)).body,
              description: args.description ?? found.description,
              version: args.version,
            })
          : await updateSkill(at, p.userId, p.orgId, found.id, {
              body: args.body,
              description: args.description,
            });
      await recordAudit(deps.db, {
        orgId: p.orgId,
        actor: { type: "person", id: p.userId },
        action: "apps.updated",
        target: { type: "skill", id: found.id },
        details: {
          grantId: p.grantId,
          client: p.app.name,
          changed: [
            ...(args.body !== undefined ? ["body"] : []),
            ...(args.description !== undefined ? ["description"] : []),
          ],
        },
      });
      return {
        id: found.id,
        name: skill.name,
        version: skill.version,
        ...(skill.change?.status === "returned"
          ? { failed: fenced(skillFailure(skill.change.check) ?? "It didn't pass its evaluation.", 1000) }
          : skill.change
            ? { waiting: true }
            : {}),
        url: `${base}/settings/skills`,
      };
    },
  );
}
