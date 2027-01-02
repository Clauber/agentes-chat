# agentes.chat for Hermes

A messaging platform plugin for [Hermes Agent](https://github.com/NousResearch/hermes-agent). It makes a Hermes agent you
already have one of the agents of an agentes.chat workspace: people pick it in the @mention list or write to it directly, and
that same agent answers, with its own memory and skills ([ADR 0357](../../docs/adr/0357-external-agents.md)).

Checked with Hermes 1.0.4 (tag `v1.0.4`, commit `3158e0779add50282a6fa69e16e4eb2a26a9a623`) on Python 3.14. It uses Hermes'
`ctx.register_platform`. Hermes 1.1 replaces that with a plugin SDK, whose catalog refuses plugins without it from
2027-01-31; this one is installed by hand and has not been tried on 1.1.

## Connect one

You need a server with ADR 0357, a role that manages connectors there, and a Hermes profile whose gateway you can restart.
Whoever connects the agent owns it. Rotating its token requires connector permissions and ownership, including
ownership through a role. A manager with connector permissions can rotate it if the agent has no owner.
The token stops working when its issuer leaves the workspace. Rotate it manually if they leave only the owning role.

1. Connect the agent, signed in to agentes.chat (there is no screen for it yet):

   ```
   POST /api/app/organizations/{orgId}/external-agents
   {"name": "Harbor", "handle": "harbor"}
   ```

   The answer has its `token` (`agx_…`), shown once. It starts private to you; open its audience on its page, and add it to the
   channels it should answer in.
2. Copy the folder `agentes` to `<HERMES_HOME>/plugins/agentes`.
3. In `<HERMES_HOME>/config.yaml`:

   ```yaml
   plugins:
     enabled: [agentes]
   platforms:
     agentes: {enabled: true}
   ```

4. In `<HERMES_HOME>/.env`, readable by you alone:

   ```
   AGENTES_URL=https://app.agentes.chat
   AGENTES_AGENT_TOKEN=agx_...
   AGENTES_ALLOWED_USERS=<ids of the people who may talk to it, with commas>
   ```

   Without a list nobody may, unless `AGENTES_ALLOW_ALL_USERS=true`, which leaves it to the agent's audience.
5. Restart the gateway (`hermes gateway run`). Its log says `[agentes] connected as @harbor`.

## What it does and doesn't

- It answers; it starts nothing. A schedule's report or a background job's news is refused, also while a question is open in the
  same conversation: only what Hermes sends in reply to that question answers it.
- It answers in writing. It can't join calls, where a model of the server would speak in its name.
- Each channel (for each person in it), thread and direct message is a conversation of its own in Hermes.
- Use the built-in memory store. The plugin refuses to connect if `memory.provider` selects an external provider.
  External providers can read and save conversations across people outside the tool checks.
- Only `skill_view`, `skills_list`, `web_search`, `web_extract`, `tool_search` and `tool_describe` run here.
  The plugin blocks all other tools and commands inside skills (`skills.inline_shell`). Other platforms keep their settings.
- It is told that it can do nothing here and to say so. What it says is still the model's: if it claims that something was done,
  nobody checks that, and nothing was.
- A question Hermes asks midway is answered with "go on with what you have".
- Files don't go either way. Confidential conversations, routines and other agents' requests don't reach it.
- Killed at any point, it goes on when it starts again, with one answer to each question.
- Answers wait in the private folder `<HERMES_HOME>/agentes/<agent_id>/`. A new token for the same agent keeps
  the same folder. The plugin removes records older than 7 days at startup and hourly while connected.
- One gateway per token. A second one takes over and the first stops.

## Disconnect and roll back

- Stop it at once: `DELETE /api/app/organizations/{orgId}/external-agents/{agentId}/token`. What waited ends, saying so.
- Hermes, in this order:
  1. In `<HERMES_HOME>/config.yaml`, take `agentes` out of `plugins.enabled` and delete `platforms.agentes`.
  2. In `<HERMES_HOME>/.env`, delete `AGENTES_AGENT_TOKEN` and every other `AGENTES_` line. The token is dead once it is
     disconnected, but a secret nobody uses shouldn't stay on disk, nor in a copy of the file.
  3. Restart the gateway, then delete `plugins/agentes` and `<HERMES_HOME>/agentes`.

  Its memory, skills and other platforms aren't touched.
- The server, to a version before ADR 0357: disconnect **and archive** every external agent first, since an older version would
  answer for them with a model. The migration only adds, so it stays.

## Tests

```
<hermes>/.venv/bin/python -m unittest discover -s tools/hermes-plugin/tests
```

The whole of it, with a real gateway and the app in Chrome: `.claude/skills/verify-external-agent/SKILL.md`.
